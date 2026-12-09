// When Audio ID can let go of its model. Header-only and free of React Native,
// so ios/tests/AudioModelKeeperTest.m can compile and run it on its own, on a
// Mac, without building the app (see .github/workflows/native-tests-ios.yml).
//
// The loaded audio_id model holds 366-612 MB of native memory, most of it
// weights ONNX Runtime expands while loading, and it used to stay loaded for
// the rest of the process: 6 of the 10 native heap reports holding it were
// taken on other screens (ImageCropEditor, My Observations, ObsDetails;
// Dec 5-9), and the crop editor waited for memory 233 times in one of those
// processes. AudioBirdId now frees it once nothing has used it for a while:
// not listening, and no recorded sound being scored. Scoring runs off the
// infer queue (ONNX Runtime sessions can run on several threads at once), so
// each scoring holds the model until it finishes, and a release scheduled
// before a later use goes ahead only if nothing has used the model since.
//
// Not thread-safe on its own: AudioBirdId calls it only on its infer queue.

#include <stdbool.h>
#include <stdint.h>

typedef struct {
  // Recorded sounds being scored with the model
  int users;
  bool listening;
  // Bumped by every change of use, so a release scheduled at one generation
  // knows whether anything has used the model since
  uint64_t generation;
} ABModelKeeper;

static inline void ABModelKeeperStartListening( ABModelKeeper *keeper )
{
  keeper->listening = true;
  keeper->generation++;
}

// Returns the generation a release scheduled now should carry
static inline uint64_t ABModelKeeperStopListening( ABModelKeeper *keeper )
{
  keeper->listening = false;
  return ++keeper->generation;
}

static inline void ABModelKeeperAcquire( ABModelKeeper *keeper )
{
  keeper->users++;
  keeper->generation++;
}

// Returns the generation a release scheduled now should carry
static inline uint64_t ABModelKeeperRelinquish( ABModelKeeper *keeper )
{
  if ( keeper->users > 0 ) keeper->users--;
  return ++keeper->generation;
}

// Whether the model is in use at all, as on a memory warning
static inline bool ABModelKeeperIdle( const ABModelKeeper *keeper )
{
  return !keeper->listening && keeper->users == 0;
}

// Whether a release scheduled at `scheduledAt` should go ahead: still idle,
// and nothing has used the model since
static inline bool ABModelKeeperShouldRelease( const ABModelKeeper *keeper, uint64_t scheduledAt )
{
  return ABModelKeeperIdle( keeper ) && keeper->generation == scheduledAt;
}
