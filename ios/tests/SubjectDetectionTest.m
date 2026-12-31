// SubjectDetection.h: where the detector looks, and what its boxes add up to,
// with a stand-in for the model that sees one or two subjects.
#import <Foundation/Foundation.h>
#import "SubjectDetection.h"

static int failures = 0;
#define CHECK( condition, ... ) \
  if ( !( condition ) ) { failures++; NSLog( @"FAILED: " __VA_ARGS__ ); }

typedef struct {
  SubjectBox    subjects[2];  // on the photo, with the score each is seen at
  int           subjectCount;
  SubjectCanvas canvases[SUBJECT_MAX_RUNS];
  int           runs;
} FakeModel;

// Writes the model's raw output for the subjects as that canvas shows them, on
// two neighbouring anchors each, and decodes it
static int fakeRun( void *context, SubjectCanvas canvas, SubjectBox *boxes )
{
  FakeModel *model = (FakeModel *)context;
  model->canvases[model->runs++] = canvas;
  int    anchors = subjectAnchorCount( canvas.side );
  float *out     = (float *)calloc( (size_t)anchors * 5, sizeof( float ) );
  for ( int i = 0; i < model->subjectCount * 2; i++ ) {
    SubjectBox s = model->subjects[i / 2];
    float cx = canvas.left + ( s.x1 + s.x2 ) / 2 * canvas.width;
    out[i]               = canvas.mirrored ? canvas.side - cx : cx;
    out[anchors + i]     = canvas.top + ( s.y1 + s.y2 ) / 2 * canvas.height;
    out[2 * anchors + i] = ( s.x2 - s.x1 ) * canvas.width;
    out[3 * anchors + i] = ( s.y2 - s.y1 ) * canvas.height;
    out[4 * anchors + i] = i % 2 ? s.conf / 2 : s.conf;
  }
  int kept = subjectDecode( out, canvas, boxes );
  free( out );
  return kept;
}

static BOOL isNear( SubjectBox a, SubjectBox b )
{
  return fabsf( a.x1 - b.x1 ) < 0.001f && fabsf( a.y1 - b.y1 ) < 0.001f
    && fabsf( a.x2 - b.x2 ) < 0.001f && fabsf( a.y2 - b.y2 ) < 0.001f;
}

int main( void )
{
  @autoreleasepool {
    SubjectBox found = { 0, 0, 0, 0, 0 }, bird = { 0.7f, 0.1f, 0.9f, 0.3f, 0.9f };

    FakeModel sure = { .subjects = { bird }, .subjectCount = 1 };
    CHECK( subjectDetect( 1024, 683, fakeRun, &sure, &found ), @"nothing found" );
    CHECK( sure.runs == SUBJECT_FIXED_VIEWS, @"%d runs though sure", sure.runs );
    CHECK( isNear( found, bird ), @"%f %f %f %f", found.x1, found.y1, found.x2, found.y2 );
    CHECK( fabsf( found.conf - 0.9f * ( 0.5f + 1 ) / 2 ) < 0.001f, @"confidence %f", found.conf );

    // Unsure of two: a window on each, the first mirrored, filled as intended
    SubjectBox other = { 0.1f, 0.5f, 0.4f, 0.9f, 0.2f };
    bird.conf = 0.3f;
    FakeModel unsure = { .subjects = { other, bird }, .subjectCount = 2 };
    CHECK( subjectDetect( 683, 1024, fakeRun, &unsure, &found ), @"nothing found" );
    CHECK( unsure.runs == SUBJECT_MAX_RUNS, @"%d runs though unsure", unsure.runs );
    CHECK( isNear( found, bird ), @"%f %f %f %f", found.x1, found.y1, found.x2, found.y2 );
    SubjectCanvas window = unsure.canvases[SUBJECT_FIXED_VIEWS];
    CHECK( window.side == SUBJECT_WINDOW_SIDE && window.mirrored
           && !unsure.canvases[SUBJECT_FIXED_VIEWS + 1].mirrored, @"wrong windows" );
    CHECK( fabsf( window.height * 0.2f - SUBJECT_WINDOW_FILL * window.side ) < 1, @"height %f", window.height );
    CHECK( window.left + window.width >= window.side - 0.01f && window.top <= 0, @"shows grey" );

    // A speck in the corner: the enlargement is capped, the window stays on the photo
    SubjectBox speck = { 0.0f, 0.0f, 0.01f, 0.01f, 0.3f };
    window = subjectWindowCanvas( 0, speck, 1024, 683 );
    CHECK( window.width == SUBJECT_WINDOW_MAX_EDGE && window.left == 0 && window.top == 0,
           @"%f %f %f", window.width, window.left, window.top );
    // A subject filling the photo: all of it, centred
    SubjectBox whole = { 0, 0, 1, 1, 0.3f };
    window = subjectWindowCanvas( 0, whole, 1024, 512 );
    CHECK( window.width == 384 && window.left == 0 && window.top == 96, @"%f %f", window.width, window.top );

    FakeModel nothing = { .subjectCount = 0 };
    CHECK( !subjectDetect( 1024, 683, fakeRun, &nothing, &found ), @"found something" );
    CHECK( nothing.runs == SUBJECT_FIXED_VIEWS, @"%d runs with nowhere to aim", nothing.runs );
  }
  if ( failures == 0 ) NSLog( @"SubjectDetection: passed" );
  return failures == 0 ? 0 : 1;
}
