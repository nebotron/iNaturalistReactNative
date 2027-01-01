# Makes audio_id.onnx calculate in fp32 instead of fp16, in one file (run last,
# after heads_int4.py). CoreML's NeuralNetwork format, the only one that opens this
# model (AudioBirdId.m), takes no fp16 nodes, and ONNX Runtime hands CoreML its
# part of the graph before turning fp16 nodes the CPU can't run into fp32 ones,
# so the fp16 model stayed on the CPU. ONNX Runtime also can't give CoreML weights
# that are in separate files. The weights are stored as before: int4 and int8 with
# their scales, so the size stays the same, under GitHub's 100 MB limit.
#
# The per-species heads become MatMulNBits, which multiplies by the int4 weights
# as they are, so they're never expanded in memory. CoreML doesn't take it, which
# keeps them on the CPU. They are five matrix products, but nearly three quarters of
# the weights: with them, CoreML wrote 805 MB to disk to open the model and peaked
# at 1.3 GB of memory, against 195 MB and 0.8 GB without.
#
#   python3 compute_fp32.py <repo>
import glob, os, sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

FP16, FP32 = TensorProto.FLOAT16, TensorProto.FLOAT


def to_fp32(t):
    t.CopyFrom(numpy_helper.from_array(numpy_helper.to_array(t).astype(np.float32), t.name))


def compute_fp32(m):
    """Returns how many casts to fp16 it changed; 0 if the model was fp32 already."""
    g = m.graph
    changed = 0
    for n in g.node:
        for a in n.attribute:
            if n.op_type == "Cast" and a.name == "to" and a.i == FP16:
                a.i = FP32; changed += 1
            if a.type == onnx.AttributeProto.TENSOR and a.t.data_type == FP16: to_fp32(a.t)
    # Weights that are only cast to fp32 anyway (the int4 scales) stay fp16
    used_as_is = {i for n in g.node if n.op_type != "Cast" for i in n.input}
    for t in g.initializer:
        if t.data_type == FP16 and t.name in used_as_is: to_fp32(t)
    # A cast of what is fp32 already does nothing, but would split CoreML's part
    kinds = {t.name: t.data_type for t in g.initializer}
    kinds.update({i.name: i.type.tensor_type.elem_type for i in g.input})
    del g.value_info[:]
    inferred = onnx.shape_inference.infer_shapes(m).graph
    kinds.update({v.name: v.type.tensor_type.elem_type for v in [*inferred.value_info, *inferred.output]})
    outputs = {o.name for o in g.output}
    same = {}
    for n in list(g.node):
        for i, name in enumerate(n.input): n.input[i] = same.get(name, name)
        if n.op_type == "Cast" and kinds.get(n.input[0]) == FP32 and n.attribute[0].i == FP32 and n.output[0] not in outputs:
            same[n.output[0]] = n.input[0]; g.node.remove(n)
    return changed


def rounded_scales(scales, base):
    """
    Each int4 weight block's scale as a byte: a fraction of its species' largest.
    Half the size of fp16.
    """
    largest = scales.astype(np.float32).max(axis=1) / 255
    codes = np.clip(np.round(scales / largest[:, None]), 1, 255).astype(np.uint8)
    return [numpy_helper.from_array(codes, f"{base}_nbits_scale_uint8"),
            numpy_helper.from_array(largest.astype(np.float32), f"{base}_nbits_scale_largest")]


def expand_scales(base):
    """The node that gives MatMulNBits its scales. ONNX Runtime folds it while loading."""
    return helper.make_node("DequantizeLinear", [f"{base}_nbits_scale_uint8", f"{base}_nbits_scale_largest"],
                            [f"{base}_nbits_scale"], axis=0)


def round_stored_scales(m):
    """Rounds the scales of a model converted before they were stored as bytes. Returns how many."""
    g = m.graph
    inits = {t.name: t for t in g.initializer}
    suffix = "_nbits_scale_fp16"
    casts = [n for n in g.node if n.op_type == "Cast" and n.input[0].endswith(suffix)]
    for n in casts:
        t = inits[n.input[0]]; base = t.name[:-len(suffix)]
        g.initializer.extend(rounded_scales(numpy_helper.to_array(t), base))
        g.initializer.remove(t)
        n.CopyFrom(expand_scales(base))
    return len(casts)


def heads_to_nbits(m):
    """
    Has each int4 head multiply by its weights as they're stored, with ONNX
    Runtime's MatMulNBits, instead of by a copy expanded to fp16 or fp32 while
    loading. Returns how many.
    """
    g = m.graph
    inits = {t.name: t for t in g.initializer}
    made_by = {o: n for n in g.node for o in n.output}
    users = {}
    for n in g.node:
        for i in n.input: users.setdefault(i, []).append(n)
    packed = [t for t in g.initializer if t.data_type == TensorProto.INT4]
    swaps, unused = {}, set()
    for t in packed:
        dequantize, = users[t.name]
        name = dequantize.output[0]; chain = [dequantize]
        while True:
            n, = users[name]
            if n.op_type not in ("Cast", "Reshape"): break
            chain.append(n); name = n.output[0]
        assert n.op_type in ("Conv", "Gemm") and n.input[1] == name, n.op_type
        reshape = next(c for c in chain if c.op_type == "Reshape")
        species, size = (int(d) for d in numpy_helper.to_array(inits[reshape.input[1]])[:2])
        block = t.dims[1]
        cast = made_by[dequantize.input[1]]
        scales = numpy_helper.to_array(inits[cast.input[0]]).reshape(species, size // block)
        bias = numpy_helper.to_array(inits[n.input[2]]).reshape(-1).astype(np.float32)
        base = t.name[:-len("_int4")]
        # MatMulNBits takes the codes unsigned, with 8 as zero, in the same order
        codes = (np.frombuffer(t.raw_data, np.uint8) ^ 0x88).reshape(species, size // block, block // 2)
        g.initializer.extend([*rounded_scales(scales, base),
                              numpy_helper.from_array(bias, f"{base}_nbits_bias"),
                              numpy_helper.from_array(codes, f"{base}_nbits")])
        conv = n.op_type == "Conv"
        x, out = n.input[0], n.output[0]
        nodes = [expand_scales(base)]
        if conv: nodes.append(helper.make_node("Transpose", [x], [f"{base}_nbits_in"], perm=[0, 2, 1]))
        # accuracy_level 1 calculates in fp32; higher ones round the inputs too
        nodes.append(helper.make_node(
            "MatMulNBits", [f"{base}_nbits_in" if conv else x, f"{base}_nbits", f"{base}_nbits_scale",
                            "", "", f"{base}_nbits_bias"],
            [f"{base}_nbits_out" if conv else out], name=n.name, domain="com.microsoft",
            K=size, N=species, bits=4, block_size=block, accuracy_level=1))
        if conv: nodes.append(helper.make_node("Transpose", [f"{base}_nbits_out"], [out], perm=[0, 2, 1]))
        swaps[out] = nodes
        unused.update(c.output[0] for c in [cast, *chain])
    nodes = []
    for n in g.node:
        if n.output[0] in swaps: nodes += swaps[n.output[0]]
        elif n.output[0] not in unused: nodes.append(n)
    del g.node[:]; g.node.extend(nodes); del g.value_info[:]
    used = {i for n in g.node for i in n.input}
    kept = [t for t in g.initializer if t.name in used]
    del g.initializer[:]; g.initializer.extend(kept)
    return len(packed)


if __name__ == "__main__":
    ios = f"{sys.argv[1]}/ios/iNaturalistReactNative"
    m = onnx.load(f"{ios}/audio_id.onnx")
    if any(n.op_type == "MatMulNBits" for n in m.graph.node):
        print(round_stored_scales(m), "heads' scales rounded")
        onnx.save(m, f"{ios}/audio_id.onnx")
        sys.exit()
    compute_fp32(m)
    print(heads_to_nbits(m), "heads use their weights as int4")
    # Names what CoreML keeps on disk. The default is a hash of the model's path,
    # which changes with every app update.
    if not any(p.key == "COREML_CACHE_KEY" for p in m.metadata_props):
        m.metadata_props.add(key="COREML_CACHE_KEY", value="audioid")
    for f in glob.glob(f"{ios}/audio_id.data*"): os.remove(f)
    onnx.save(m, f"{ios}/audio_id.onnx")
