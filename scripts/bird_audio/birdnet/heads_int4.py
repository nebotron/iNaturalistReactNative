# Stores the per-species heads of audio_id.onnx as int4 instead of int8, and its
# encoder as int8 (run once, after build_model.py). Plain rounding to 4 bits changes too many
# detections, so each weight's rounding error is made up for in the weights
# after it, weighted by how the heads' inputs vary together on real clips
# (GPTQ, https://arxiv.org/abs/2210.17323), with a scale per 16 weights.
#
#   python3 heads_int4.py <repo> <clips>
#
# <clips> is the --cache folder of ../eval_clips.py (.f32 files). They only steer
# the rounding, and nothing of them is kept. Needs numpy, scipy, onnx, onnxruntime.
import glob, os, sys, tempfile

import numpy as np
import onnx
import onnxruntime as ort
from onnx import TensorProto, helper, numpy_helper
from onnx.utils import Extractor
from scipy.linalg import cholesky

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
from model_files import save_weights
from onnx_weights import store_int8

BLOCK, DAMP = 16, .05
HEADS = ["att_block.att", "att_block.cla", "att_block2.att", "att_block2.cla", "head"]


def head_inputs(m, names):
    """The tensor each head is applied to."""
    weights = {f"{n}.weight": n for n in names}
    return {weights[i]: node.input[0] for node in m.graph.node for i in node.input[1:2] if i in weights}


def covariance(model_path, m, clips):
    """X^T X / n of each head's input over the clips' middle windows."""
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    from eval_clips import SR, WIN, load_clip
    inputs = head_inputs(m, HEADS); tensors = sorted(set(inputs.values()))
    with tempfile.TemporaryDirectory() as d:
        encoder = Extractor(onnx.shape_inference.infer_shapes(m)).extract_model([m.graph.input[0].name], tensors)
        onnx.save(encoder, f"{d}/encoder.onnx")
        s = ort.InferenceSession(f"{d}/encoder.onnx")
    total, count = {t: 0 for t in tensors}, {t: 0 for t in tensors}
    ids = sorted(os.path.basename(f)[:-4] for f in glob.glob(f"{clips}/*.f32"))
    assert len(ids) >= 200, "too few clips to steer the rounding"
    for clip in ids:
        x = load_clip(clip, clips)[SR:SR + WIN]
        out = s.run(tensors, {m.graph.input[0].name: x[None]})
        if any(np.isnan(o).any() for o in out): continue  # clipped audio overflows fp16
        for t, o in zip(tensors, out):
            o = o.astype(np.float64)
            if o.ndim == 3: o = o.transpose(0, 2, 1).reshape(-1, o.shape[1])
            total[t] = total[t] + o.T @ o; count[t] += len(o)
    return {n: total[t] / count[t] for n, t in inputs.items()}


def quantize(w, h):
    """int4 codes and fp16 scales [species, blocks] for weights w [species, inputs]."""
    n = w.shape[1]
    inverse = np.linalg.inv(h + np.eye(n) * DAMP * np.mean(np.diag(h)))
    u = cholesky((inverse + inverse.T) / 2).astype(np.float32)
    w = w.copy(); codes = np.zeros(w.shape, np.int8); scales = np.zeros((len(w), n // BLOCK), np.float16)
    for start in range(0, n, BLOCK):
        end = start + BLOCK; x = w[:, start:end]; top = np.abs(x).max(1, keepdims=True); best = None
        for shrink in np.linspace(.6, 1, 7):
            s = (top * shrink / 7).astype(np.float16).astype(np.float32); s[s == 0] = 1
            error = ((np.clip(np.round(x / s), -8, 7) * s - x) ** 2).sum(1, keepdims=True)
            if best is None: best, scale = error, s
            else: scale = np.where(error < best, s, scale); best = np.minimum(best, error)
        scales[:, start // BLOCK] = scale[:, 0]
        errors = np.zeros((len(w), BLOCK), np.float32)
        for c in range(start, end):
            q = np.clip(np.round(w[:, c:c + 1] / scale), -8, 7); codes[:, c] = q[:, 0]
            e = (w[:, c:c + 1] - q * scale) / u[c, c]; errors[:, c - start:c - start + 1] = e
            w[:, c + 1:end] -= e @ u[c:c + 1, c + 1:end]
        w[:, end:] -= errors @ u[start:end, end:]
    return codes, scales


def store_int4(m, name, codes, scales):
    """
    Replaces a head's int8 weights and the nodes that undo them. A scale per
    block needs opset 21's DequantizeLinear, and raising the opset would change
    what CoreML is given, so each block is a row of ORT's own DequantizeLinear.
    ORT folds these nodes while loading, as it did the int8 ones.
    """
    g, w = m.graph, f"{name}.weight"
    shape = next(list(t.dims) for t in g.initializer if t.name == f"{w}_int8")
    for t in [t for t in g.initializer if t.name in (f"{w}_int8", f"{w}_scale")]: g.initializer.remove(t)
    at = next(i for i, n in enumerate(g.node) if f"{w}_int8" in n.input)
    for n in [n for n in g.node if w in n.output or f"{w}_int8" in n.input]: g.node.remove(n)
    nibbles = codes.reshape(-1).astype(np.uint8) & 15
    packed = TensorProto(name=f"{w}_int4", data_type=TensorProto.INT4, dims=[codes.size // BLOCK, BLOCK],
                         raw_data=(nibbles[::2] | nibbles[1::2] << 4).tobytes())
    g.initializer.extend([packed, numpy_helper.from_array(scales.reshape(-1), f"{w}_scale_fp16"),
                          numpy_helper.from_array(np.array(shape, np.int64), f"{w}_shape")])
    for i, n in enumerate([
        helper.make_node("Cast", [f"{w}_scale_fp16"], [f"{w}_scale"], to=TensorProto.FLOAT),
        helper.make_node("DequantizeLinear", [packed.name, f"{w}_scale"], [f"{w}_blocks"], domain="com.microsoft", axis=0),
        helper.make_node("Cast", [f"{w}_blocks"], [f"{w}_blocks_fp16"], to=TensorProto.FLOAT16),
        helper.make_node("Reshape", [f"{w}_blocks_fp16", f"{w}_shape"], [w]),
    ]): g.node.insert(at + i, n)


def save(m, ios):
    """Stores the encoder's weights as int8 and writes the model, with the heads in the last file."""
    store_int8(m)  # takes only fp16 matrices, so not the heads, which are int4 by now
    inits = list(m.graph.initializer)
    is_head = lambda t: any(t.name.startswith(f"{n}.weight") for n in HEADS)
    heads = [t for t in inits if is_head(t)]
    rest = [t for t in inits if not is_head(t)]
    del m.graph.initializer[:]; m.graph.initializer.extend(rest + heads)
    return save_weights(m, ios, first_of_file=heads[0].name)


def main():
    repo, clips = sys.argv[1:3]; ios = f"{repo}/ios/iNaturalistReactNative"
    m = onnx.load(f"{ios}/audio_id.onnx"); inits = {t.name: t for t in m.graph.initializer}
    assert f"{HEADS[0]}.weight_int8" in inits, "the heads aren't int8: run build_model.py first"
    h = covariance(f"{ios}/audio_id.onnx", m, clips)
    if not any(o.domain == "com.microsoft" for o in m.opset_import): m.opset_import.append(helper.make_opsetid("com.microsoft", 1))
    for name in HEADS:
        q, s = (numpy_helper.to_array(inits[f"{name}.weight_{k}"]) for k in ("int8", "scale"))
        store_int4(m, name, *quantize(q.reshape(len(q), -1).astype(np.float32) * s[:, None], h[name]))
        print(name, flush=True)
    print(save(m, ios), "weight files")


if __name__ == "__main__":
    main()
