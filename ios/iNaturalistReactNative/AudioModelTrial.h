// Whether this phone should run Audio ID's model on CoreML. Header-only and free
// of React Native, like AudioModelKeeper.h (ios/tests/AudioModelTrialTest.m).
//
// CoreML decides for itself what runs on the Neural Engine, which calculates in
// fp16, so neither its scores nor its cost can be known off the phone: on Macs
// without one it used more CPU than ONNX Runtime does. So the model opens on the
// CPU until CoreML has scored AB_TRIAL_WINDOWS windows of live sound alongside
// it, and is used from the next time the model opens only if its scores matched
// and it took less of the CPU.
//
// Not thread-safe on its own: AudioBirdId calls it only on its infer queue.

#include <math.h>
#include <stdbool.h>
#include <stddef.h>

// Windows compared, each with something scored at least AB_TRIAL_MIN_SCORE on the
// CPU: silence would match whatever CoreML does
#define AB_TRIAL_WINDOWS   12
#define AB_TRIAL_MIN_SCORE 0.2f
// For the mean over the windows of the most any species' score differed. fp16
// rounding alone (the model before Dec 31 against the fp32 one, on 463 labeled field
// clips) kept that under 0.1 in 99.9% of random dozens, but moved one window's by up
// to 0.4, so no single window decides.
#define AB_TRIAL_MAX_DIFF  0.1f
// A trial cut short by the app ending is tried again, but not for ever: it may be
// what ended the app
#define AB_TRIAL_MAX_STARTS 3

typedef struct {
  int   windows;
  float diffs;      // the largest difference in each window, summed
  bool  notANumber; // CoreML had no score where the CPU had one
  double cpuMs, coreMLMs;           // run time, summed
  double cpuUsedMs, coreMLUsedMs;   // CPU time the app used meanwhile, summed
} ABModelTrial;

typedef enum { ABTrialGoing, ABTrialPassed, ABTrialFailed } ABTrialResult;

// Whether a window with these CPU scores is worth running on CoreML too
static inline bool ABModelTrialWants( const float *cpu, size_t count )
{
  for ( size_t i = 0; i < count; i++ ) if ( cpu[i] >= AB_TRIAL_MIN_SCORE ) return true;
  return false;
}

static inline void ABModelTrialAdd( ABModelTrial *trial, const float *cpu, const float *coreML,
                                    size_t count )
{
  trial->windows++;
  float largest = 0;
  for ( size_t i = 0; i < count; i++ ) {
    if ( isnan( cpu[i] ) ) continue;
    if ( isnan( coreML[i] ) ) trial->notANumber = true;
    else largest = fmaxf( largest, fabsf( cpu[i] - coreML[i] ) );
  }
  trial->diffs += largest;
}

static inline ABTrialResult ABModelTrialResult( const ABModelTrial *trial )
{
  if ( trial->notANumber ) return ABTrialFailed;
  if ( trial->windows < AB_TRIAL_WINDOWS ) return ABTrialGoing;
  if ( trial->diffs / trial->windows > AB_TRIAL_MAX_DIFF ) return ABTrialFailed;
  return trial->coreMLUsedMs < trial->cpuUsedMs ? ABTrialPassed : ABTrialFailed;
}
