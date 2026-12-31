# variants.py <converted model> <out dir>: one = all fp32 in one file; heads = the per-species heads left in fp16, for the CPU
import copy, sys, onnx
from onnx import TensorProto as T, helper as h
m = onnx.load(sys.argv[1])
def save(m, key):
    p = m.metadata_props.add(); p.key = "COREML_CACHE_KEY"; p.value = key
    onnx.save(m, f"{sys.argv[2]}/{key}.onnx")
save(copy.deepcopy(m), "one")
g = m.graph
cons = {}
for n in g.node:
    for i in n.input: cons.setdefault(i, []).append(n)
heads, todo = [], [t.name for t in g.initializer if t.name.endswith("_int4")]
while todo:
    for n in cons.get(todo.pop(), []):
        if n.op_type in ("DequantizeLinear", "Reshape", "Cast", "Transpose"): todo += n.output
        elif n not in heads: heads.append(n)
new = []
for n in g.node:
    if n not in heads: new.append(n); continue
    print(n.op_type, n.name, file=sys.stderr)
    for i, x in enumerate(n.input):
        c = f"{n.name}_in{i}_fp16"; new.append(h.make_node("Cast", [x], [c], to=T.FLOAT16)); n.input[i] = c
    o = n.output[0]; n.output[0] = o + "_fp16"; new.append(n); new.append(h.make_node("Cast", [n.output[0]], [o], to=T.FLOAT))
del g.node[:]; g.node.extend(new); del g.value_info[:]
save(m, "heads")
