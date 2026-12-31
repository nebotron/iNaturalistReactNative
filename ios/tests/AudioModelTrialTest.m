// Tests for ios/iNaturalistReactNative/AudioModelTrial.h, which decides whether a
// phone runs Audio ID's model on CoreML. Run by ios/tests/run.sh.

#import <Foundation/Foundation.h>
#import "AudioModelTrial.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
  if ( !( cond ) ) { \
    failures++; \
    fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
    fprintf( stderr, __VA_ARGS__ ); \
    fprintf( stderr, "\n" ); \
  } \
} while ( 0 )

static ABModelTrial trialOf( int windows, float coreMLScore, double coreMLUsedMs )
{
  ABModelTrial trial = { 0 };
  const float cpu[] = { 0.01f, 0.8f };
  const float coreML[] = { 0.01f, coreMLScore };
  for ( int i = 0; i < windows; i++ ) {
    ABModelTrialAdd( &trial, cpu, coreML, 2 );
    trial.cpuUsedMs += 300;
    trial.coreMLUsedMs += coreMLUsedMs;
  }
  return trial;
}

int main( void )
{
  ABModelTrial same = trialOf( AB_TRIAL_WINDOWS - 1, 0.81f, 50 );
  CHECK( ABModelTrialResult( &same ) == ABTrialGoing, "decided before enough windows" );
  same = trialOf( AB_TRIAL_WINDOWS, 0.81f, 50 );
  CHECK( ABModelTrialResult( &same ) == ABTrialPassed, "matching scores for less CPU didn't pass" );
  ABModelTrial costly = trialOf( AB_TRIAL_WINDOWS, 0.81f, 400 );
  CHECK( ABModelTrialResult( &costly ) == ABTrialFailed, "passed while using more CPU" );
  ABModelTrial off = trialOf( AB_TRIAL_WINDOWS, 0.6f, 50 );
  CHECK( ABModelTrialResult( &off ) == ABTrialFailed, "passed with scores 0.2 off" );
  // As fp16 rounding does now and then
  ABModelTrial once = trialOf( AB_TRIAL_WINDOWS - 1, 0.81f, 50 );
  const float cpu[] = { 0.8f }, rounded[] = { 0.4f };
  ABModelTrialAdd( &once, cpu, rounded, 1 );
  CHECK( ABModelTrialResult( &once ) == ABTrialPassed, "failed over a single window" );
  ABModelTrial nan = trialOf( 1, NAN, 50 );
  CHECK( ABModelTrialResult( &nan ) == ABTrialFailed, "a missing score didn't fail" );

  // What the CPU had no score for either says nothing about CoreML
  ABModelTrial bothNaN = { 0 };
  const float none[] = { NAN };
  ABModelTrialAdd( &bothNaN, none, none, 1 );
  CHECK( ABModelTrialResult( &bothNaN ) == ABTrialGoing, "failed over the CPU's own missing score" );

  const float silence[] = { 0.01f, 0.05f }, bird[] = { 0.01f, 0.3f };
  CHECK( !ABModelTrialWants( silence, 2 ), "compared silence" );
  CHECK( !ABModelTrialWants( none, 1 ), "compared a window without scores" );
  CHECK( ABModelTrialWants( bird, 2 ), "skipped a window with a bird" );

  if ( failures ) {
    fprintf( stderr, "AudioModelTrialTest: %d failure(s)\n", failures );
    return 1;
  }
  printf( "AudioModelTrialTest: ok\n" );
  return 0;
}
