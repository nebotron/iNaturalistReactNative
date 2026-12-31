# Makes audio_id.onnx calculate in fp32 instead of fp16, in one file (run last,
# after heads_int4.py). CoreML's NeuralNetwork format, the only one that opens this
# model (AudioBirdId.m), takes no fp16 nodes, and ONNX Runtime hands CoreML its
# part of the graph before turning fp16 nodes the CPU can't run into fp32 ones,
# so the fp16 model stayed on the CPU. ONNX Runtime also can't give CoreML weights
# that are in separate files. The weights are stored as before: int4 and int8 with
# their scales, so the size stays the same, under GitHub's 100 MB limit.
#
# The per-species heads stay fp16, which keeps them on the CPU. They are five
# matrix products, but nearly three quarters of the weights: with them, CoreML
# wrote 805 MB to disk to open the model and peaked at 1.3 GB of memory, against
# 195 MB and 0.8 GB without.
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


def heads_to_fp16(m):
    """Has the nodes that use the int4 weights calculate in fp16. Returns how many."""
    g = m.graph
    users = {}
    for n in g.node:
        for i in n.input: users.setdefault(i, []).append(n)
    heads, todo = [], [t.name for t in g.initializer if t.name.endswith("_int4")]
    while todo:
        for n in users.get(todo.pop(), []):
            if n.op_type in ("DequantizeLinear", "Reshape", "Cast", "Transpose"): todo += n.output
            elif n not in heads: heads.append(n)
    nodes = []
    for n in g.node:
        if n not in heads: nodes.append(n); continue
        for i, name in enumerate(n.input):
            n.input[i] = f"{n.name}_input{i}_fp16"
            nodes.append(helper.make_node("Cast", [name], [n.input[i]], to=FP16))
        out = n.output[0]; n.output[0] = out + "_fp16"
        nodes += [n, helper.make_node("Cast", [n.output[0]], [out], to=FP32)]
    del g.node[:]; g.node.extend(nodes); del g.value_info[:]
    return len(heads)


if __name__ == "__main__":
    ios = f"{sys.argv[1]}/ios/iNaturalistReactNative"
    m = onnx.load(f"{ios}/audio_id.onnx")
    if any(p.key == "COREML_CACHE_KEY" for p in m.metadata_props): sys.exit("already converted")
    compute_fp32(m)
    print(heads_to_fp16(m), "nodes left in fp16")
    # Names what CoreML keeps on disk. The default is a hash of the model's path,
    # which changes with every app update.
    m.metadata_props.add(key="COREML_CACHE_KEY", value="audioid")
    for f in glob.glob(f"{ios}/audio_id.data*"): os.remove(f)
    onnx.save(m, f"{ios}/audio_id.onnx")
