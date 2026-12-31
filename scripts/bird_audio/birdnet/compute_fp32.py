# Makes audio_id.onnx calculate in fp32 instead of fp16 (run last, after
# heads_int4.py). CoreML's NeuralNetwork format, the only one that opens this
# model (AudioBirdId.m), takes no fp16 nodes, and ONNX Runtime hands CoreML its
# part of the graph before turning fp16 nodes the CPU can't run into fp32 ones,
# so the fp16 model stayed on the CPU. The weights are stored as before: int4
# and int8 with their scales, so the files stay the same size.
#
#   python3 compute_fp32.py <repo>
import os, sys

import numpy as np
import onnx
from onnx import TensorProto, numpy_helper

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from model_files import save_weights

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


if __name__ == "__main__":
    ios = f"{sys.argv[1]}/ios/iNaturalistReactNative"
    m = onnx.load(f"{ios}/audio_id.onnx")
    first_head = next(t.name for t in m.graph.initializer if t.name.endswith("_int4"))
    if not compute_fp32(m): sys.exit("already calculates in fp32")
    print(save_weights(m, ios, first_of_file=first_head), "weight files")
