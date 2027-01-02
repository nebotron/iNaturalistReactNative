// Whether this phone should run the subject detector on CoreML: the CPU's answers
// are used until CoreML has detected a few dozen of the same photos alongside it,
// and CoreML's from then on if its boxes matched for less CPU time. Header-only and free of React Native, like SubjectDetection.h
// (ios/tests/SubjectModelTrialTest.m).
//
// CoreML decides for itself what runs on the Neural Engine, which calculates in
// fp16, so neither its boxes nor its cost can be known off the phone.
//
// Not thread-safe on its own: ImageCropper calls it only on its detection queue.

#ifndef SubjectModelTrial_h
#define SubjectModelTrial_h

#import <Foundation/Foundation.h>
#include <math.h>
#include <stdbool.h>
#include "SubjectDetection.h"

// Raise it to run the trial again on phones that have finished one
#define SUBJECT_TRIAL_VERSION    2
#define SUBJECT_TRIAL_PHOTOS     36
// Seconds between compared photos: the next photo waits while one is compared,
// so a page of them mustn't all be
#define SUBJECT_TRIAL_SPACING_S  5
// Opening CoreML is tried again when the app ends meanwhile, but not for ever:
// it may be what ended the app
#define SUBJECT_TRIAL_MAX_STARTS 3
// Opening the model twice more mustn't be what iOS kills the app for
#define SUBJECT_TRIAL_MIN_FREE_MB 1000
// A box this close to the CPU's crops a photo about the same
#define SUBJECT_TRIAL_CLOSE_IOU  0.9f
// What it takes to be used. The first phone's trial (Jan 2) had a mean IoU of
// 0.997, no box below 0.987 and no confidence off by more than 0.011.
#define SUBJECT_TRIAL_MIN_MEAN_IOU  0.98
#define SUBJECT_TRIAL_MAX_CONF_DIFF 0.05
// Photos only one of them finds a subject in, or whose boxes aren't close: one
// that the detector was barely sure of can go either way
#define SUBJECT_TRIAL_MAX_STRAYS    1

// One way of detecting one photo's subject
typedef struct {
  bool       ran;    // false when a run of the model failed
  bool       found;
  SubjectBox box;    // when found
  double     ms, usedMs;  // time taken, and CPU time the app used meanwhile
} SubjectTrialRun;

// Kept between launches as it is in memory, so a change to it needs a new
// SUBJECT_TRIAL_VERSION
typedef struct {
  int    photos, errors;
  int    both, onlyCPU, onlyCoreML;  // who found a subject
  int    close;                      // of both, by SUBJECT_TRIAL_CLOSE_IOU
  double overlap, worstMismatch;     // IoU summed, and the largest 1 - IoU
  double largestEdge, largestConf;   // differences; edges as a share of the photo
  double cpuMs, coreMLMs, cpuUsedMs, coreMLUsedMs;  // summed, without errors
} SubjectModelTrial;

static inline void subjectTrialAdd( SubjectModelTrial *trial, SubjectTrialRun cpu, SubjectTrialRun coreML )
{
  trial->photos++;
  if ( !coreML.ran ) { trial->errors++; return; }
  trial->cpuMs        += cpu.ms;
  trial->coreMLMs     += coreML.ms;
  trial->cpuUsedMs    += cpu.usedMs;
  trial->coreMLUsedMs += coreML.usedMs;
  if ( cpu.found && !coreML.found ) trial->onlyCPU++;
  if ( !cpu.found && coreML.found ) trial->onlyCoreML++;
  if ( !cpu.found || !coreML.found ) return;
  trial->both++;
  float iou = subjectIOU( cpu.box, coreML.box );
  if ( !( iou >= 0 ) ) iou = 0;  // a box that isn't a number
  if ( iou >= SUBJECT_TRIAL_CLOSE_IOU ) trial->close++;
  trial->overlap      += iou;
  trial->worstMismatch = fmax( trial->worstMismatch, 1 - iou );
  double edge = fmax( fmax( fabsf( cpu.box.x1 - coreML.box.x1 ), fabsf( cpu.box.x2 - coreML.box.x2 ) ),
                      fmax( fabsf( cpu.box.y1 - coreML.box.y1 ), fabsf( cpu.box.y2 - coreML.box.y2 ) ) );
  trial->largestEdge = fmax( trial->largestEdge, edge );
  trial->largestConf = fmax( trial->largestConf, fabsf( cpu.box.conf - coreML.box.conf ) );
}

static inline double subjectTrialRounded( double value, double places )
{
  return round( value * places ) / places;
}

// What the app log gets (subject_coreml_trial). Times are means per photo.
static inline NSDictionary<NSString *, id> *subjectTrialReport( const SubjectModelTrial *trial )
{
  NSMutableDictionary<NSString *, id> *report = [@{
    @"photos": @( trial->photos ), @"errors": @( trial->errors ),
  } mutableCopy];
  int timed = trial->photos - trial->errors;
  if ( timed > 0 ) {
    report[@"cpuMs"]        = @( round( trial->cpuMs / timed ) );
    report[@"coreMLMs"]     = @( round( trial->coreMLMs / timed ) );
    report[@"cpuUsedMs"]    = @( round( trial->cpuUsedMs / timed ) );
    report[@"coreMLUsedMs"] = @( round( trial->coreMLUsedMs / timed ) );
    report[@"foundByBoth"]       = @( trial->both );
    report[@"foundOnlyByCPU"]    = @( trial->onlyCPU );
    report[@"foundOnlyByCoreML"] = @( trial->onlyCoreML );
  }
  if ( trial->both > 0 ) {
    report[@"meanIOU"]     = @( subjectTrialRounded( trial->overlap / trial->both, 1e4 ) );
    report[@"worstIOU"]    = @( subjectTrialRounded( 1 - trial->worstMismatch, 1e4 ) );
    report[@"closeBoxes"]  = @( trial->close );
    report[@"largestEdgeDiff"]       = @( subjectTrialRounded( trial->largestEdge, 1e4 ) );
    report[@"largestConfidenceDiff"] = @( subjectTrialRounded( trial->largestConf, 1e4 ) );
  }
  return report;
}

// Whether a finished trial lets CoreML take over
static inline bool subjectTrialPassed( const SubjectModelTrial *trial )
{
  if ( trial->photos < SUBJECT_TRIAL_PHOTOS || trial->errors > 0 || trial->both == 0 ) return false;
  int strays = trial->onlyCPU + trial->onlyCoreML + trial->both - trial->close;
  return strays <= SUBJECT_TRIAL_MAX_STRAYS
    && trial->overlap / trial->both >= SUBJECT_TRIAL_MIN_MEAN_IOU
    && trial->largestConf <= SUBJECT_TRIAL_MAX_CONF_DIFF
    && trial->coreMLUsedMs < trial->cpuUsedMs;
}

// A trial counts for one version of it, model and iOS version. Nil without a
// modelKey (ABModelKey).
static inline NSString *subjectTrialVersion( NSString *modelKey )
{
  return modelKey ? [NSString stringWithFormat:@"%d-%@", SUBJECT_TRIAL_VERSION, modelKey] : nil;
}

// What's kept between launches: how often opening has started without a photo
// compared since, and the trial so far
static inline NSDictionary<NSString *, id> *subjectTrialSaved( const SubjectModelTrial *trial, int starts,
                                                                   NSString *version )
{
  return @{ @"version": version, @"starts": @( starts ),
            @"trial": [NSData dataWithBytes:trial length:sizeof *trial] };
}

// Reads that back, or starts over from anything else. Returns the starts.
static inline int subjectTrialRestore( NSDictionary *saved, NSString *version, SubjectModelTrial *trial )
{
  *trial = ( SubjectModelTrial ){ 0 };
  NSData *data = saved[@"trial"];
  if ( ![saved[@"version"] isEqual:version] || data.length != sizeof *trial ) return 0;
  [data getBytes:trial length:sizeof *trial];
  return [saved[@"starts"] intValue];
}

#endif
