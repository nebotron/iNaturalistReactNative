// What the audio model adds to the app's memory at each stage of its use, for
// the app log. Header-only and free of React Native, so
// ios/tests/AudioModelMemoryTest.m can run it on its own.
//
// Opening Audio ID adds 450-930 MB for a 75 MB model (memory_jump, Dec 28-31),
// without saying whether that comes from opening the model, from its first run
// or from what surrounds it. Each stage logs a perf_audio_mem line with the
// footprint (what iOS's memory limit is measured on) and the part of it in use
// through malloc, before and after. Memory CoreML holds outside malloc shows in
// the first figure only.

#include <mach/mach.h>
#include <malloc/malloc.h>
#include <stdio.h>

typedef struct {
  double footprintMB;
  double mallocMB;
} ABMemory;

static inline ABMemory ABMemoryNow( void )
{
  ABMemory memory = { 0 };
  task_vm_info_data_t info;
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  if ( task_info( mach_task_self( ), TASK_VM_INFO, (task_info_t)&info, &count ) == KERN_SUCCESS ) {
    memory.footprintMB = info.phys_footprint / 1048576.0;
  }
  malloc_statistics_t heap = { 0 };
  malloc_zone_statistics( NULL, &heap );
  memory.mallocMB = heap.size_in_use / 1048576.0;
  return memory;
}

static inline void ABMemoryLine( char *line, size_t size, const char *stage,
                                 ABMemory before, ABMemory after )
{
  snprintf( line, size, "perf_audio_mem %s: footprint %.0f to %.0f MB, malloc %.0f to %.0f MB",
            stage, before.footprintMB, after.footprintMB, before.mallocMB, after.mallocMB );
}
