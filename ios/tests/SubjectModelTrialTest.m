// SubjectModelTrial.h: what the app log says about the subject detector on
// CoreML beside the CPU.
#import <Foundation/Foundation.h>
#import "SubjectModelTrial.h"

static int failures = 0;
#define CHECK( condition, ... ) \
  if ( !( condition ) ) { failures++; NSLog( @"FAILED: " __VA_ARGS__ ); }

static SubjectTrialRun foundIn( SubjectBox box, double ms, double usedMs )
{
  return ( SubjectTrialRun ){ true, true, box, ms, usedMs };
}

static BOOL reads( NSDictionary *report, NSString *key, double expected )
{
  return report[key] && fabs( [report[key] doubleValue] - expected ) < 0.0002;
}

int main( void )
{
  @autoreleasepool {
    SubjectBox bird = { 0.2f, 0.2f, 0.6f, 0.6f, 0.8f }, shifted = { 0.2f, 0.2f, 0.6f, 0.4f, 0.7f };
    SubjectTrialRun none = { true, false, { 0, 0, 0, 0, 0 }, 100, 50 }, failed = { 0 };

    SubjectModelTrial trial = { 0 };
    subjectTrialAdd( &trial, foundIn( bird, 400, 700 ), foundIn( bird, 100, 50 ) );
    subjectTrialAdd( &trial, foundIn( bird, 200, 300 ), foundIn( shifted, 100, 150 ) );
    NSDictionary *report = subjectTrialReport( &trial );
    CHECK( reads( report, @"photos", 2 ) && reads( report, @"errors", 0 ), "counts %@", report );
    CHECK( reads( report, @"cpuMs", 300 ) && reads( report, @"coreMLMs", 100 ), "times %@", report );
    CHECK( reads( report, @"cpuUsedMs", 500 ) && reads( report, @"coreMLUsedMs", 100 ),
           "CPU times %@", report );
    CHECK( reads( report, @"meanIOU", 0.75 ) && reads( report, @"worstIOU", 0.5 ), "overlap %@", report );
    CHECK( reads( report, @"closeBoxes", 1 ), "close boxes %@", report );
    CHECK( reads( report, @"largestEdgeDiff", 0.2 ) && reads( report, @"largestConfidenceDiff", 0.1 ),
           "largest differences %@", report );

    // A subject only one of them finds is counted, without a box to compare
    subjectTrialAdd( &trial, foundIn( bird, 300, 500 ), none );
    subjectTrialAdd( &trial, none, foundIn( bird, 100, 100 ) );
    subjectTrialAdd( &trial, none, none );
    report = subjectTrialReport( &trial );
    CHECK( reads( report, @"foundByBoth", 2 ) && reads( report, @"foundOnlyByCPU", 1 )
           && reads( report, @"foundOnlyByCoreML", 1 ), "who found subjects %@", report );
    CHECK( reads( report, @"meanIOU", 0.75 ), "a missing box changed the overlap %@", report );

    // A failed run says nothing about time or boxes, but uses up a photo
    double before = [report[@"cpuMs"] doubleValue];
    subjectTrialAdd( &trial, foundIn( bird, 9000, 9000 ), failed );
    report = subjectTrialReport( &trial );
    CHECK( reads( report, @"photos", 6 ) && reads( report, @"errors", 1 )
           && reads( report, @"cpuMs", before ), "a failed run %@", report );

    SubjectBox broken = { NAN, NAN, NAN, NAN, NAN };
    SubjectModelTrial odd = { 0 };
    subjectTrialAdd( &odd, foundIn( bird, 1, 1 ), foundIn( broken, 1, 1 ) );
    report = subjectTrialReport( &odd );
    CHECK( reads( report, @"worstIOU", 0 ) && reads( report, @"closeBoxes", 0 ),
           "a box that isn't a number %@", report );
    CHECK( [NSJSONSerialization isValidJSONObject:report], "can't be logged %@", report );

    SubjectModelTrial empty = { 0 };
    CHECK( [subjectTrialReport( &empty ) isEqual:( @{ @"photos": @0, @"errors": @0 } )],
           "an empty trial %@", subjectTrialReport( &empty ) );

    // Kept between launches
    SubjectModelTrial restored;
    int starts = subjectTrialRestore( subjectTrialSaved( &trial, 2 ), &restored );
    CHECK( starts == 2 && !memcmp( &restored, &trial, sizeof trial ), "restored with %d starts", starts );
    CHECK( subjectTrialRestore( nil, &restored ) == 0 && restored.photos == 0, "restored nothing" );
    NSMutableDictionary *older = [subjectTrialSaved( &trial, 2 ) mutableCopy];
    older[@"version"] = @0;
    CHECK( subjectTrialRestore( older, &restored ) == 0 && restored.photos == 0,
           "kept an older version's trial" );
    older[@"version"] = @SUBJECT_TRIAL_VERSION;
    older[@"trial"] = [NSData dataWithBytes:"x" length:1];
    CHECK( subjectTrialRestore( older, &restored ) == 0 && restored.photos == 0,
           "read a trial of another size" );
  }
  if ( failures ) return 1;
  NSLog( @"SubjectModelTrialTest passed" );
  return 0;
}
