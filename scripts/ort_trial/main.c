// The smallest program that links ONNX Runtime the way the app does, to
// measure what the linker keeps of it
#include "onnxruntime_c_api.h"
int main( void ) { return OrtGetApiBase()->GetApi( ORT_API_VERSION ) == 0; }
