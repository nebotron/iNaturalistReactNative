// Where the subject detector looks, and what its boxes add up to: everything
// about detectSubjectBoundsYOLO (ImageCropper.m) but drawing and running the
// model. Plain C, so ios/tests/SubjectDetectionTest.m can run it. Mirrored in
// scripts/cache_detections.py (detect_subject); change both together, and bump
// DETECTOR_VERSION in src/sharedHelpers/cropLogReview.ts.
#ifndef SubjectDetection_h
#define SubjectDetection_h

#include <math.h>
#include <stdbool.h>
#include <stdlib.h>

#define SUBJECT_CONF_THRESH 0.05f  // separates noise from detections
#define SUBJECT_NMS_IOU     0.45f
#define SUBJECT_MAX_DETS    16     // kept per run
#define SUBJECT_FUSION_IOU  0.55f
#define SUBJECT_REFINE_IOU  0.80f

// The model runs on the whole photo twice, then on windows aimed at the best
// and second best boxes those found, for as long as it isn't sure. Every canvas
// is a fixed square, so the model only ever sees two input shapes: ONNX Runtime
// appears to keep working buffers per shape.
#define SUBJECT_FIXED_VIEWS  2
#define SUBJECT_WINDOWS      2
#define SUBJECT_MAX_RUNS     ( SUBJECT_FIXED_VIEWS + SUBJECT_WINDOWS )
#define SUBJECT_MAX_BOXES    ( SUBJECT_MAX_RUNS * SUBJECT_MAX_DETS )
#define SUBJECT_WINDOW_SIDE  384
#define SUBJECT_WINDOW_FILL  0.6f     // the box's longer side, of the window's
#define SUBJECT_WINDOW_MAX_EDGE 2048.0f  // never enlarge a photo past this

// The photo's longer edge on the canvas, and the canvas: zoomed in, where the
// middle 63% shows and small subjects are easier to find, and zoomed out, with
// a grey margin, where large ones are. Each run's scores are multiplied by its
// weight: the zoom-in often sees only part of a large subject, and the window
// aimed at the best box sees it best.
static const struct { float drawnLongEdge; int side; float weight; } kSubjectViews[SUBJECT_FIXED_VIEWS] = {
  { 914.0f, 576, 0.5f },
  { 320.0f, 384, 1.0f },
};
static const float kSubjectWindowWeights[SUBJECT_WINDOWS] = { 1.5f, 1.0f };
// A window is skipped, and those after it, once the best box is this sure
static const float kSubjectWindowBelow[SUBJECT_WINDOWS] = { 0.6f, 0.4f };

// Corners as fractions of the photo, or canvas pixels while decoding
typedef struct { float x1, y1, x2, y2, conf; } SubjectBox;

// The photo's rectangle on a side × side canvas, which clips it, optionally
// mirroring the whole canvas afterwards
typedef struct { int side; bool mirrored; float left, top, width, height; } SubjectCanvas;

static inline float subjectClamp( float v, float low, float high )
{
  return v < low ? low : v > high ? high : v;
}

static inline SubjectCanvas subjectViewCanvas( int view, float photoW, float photoH )
{
  float scale = kSubjectViews[view].drawnLongEdge / fmaxf( photoW, photoH );
  int   side  = kSubjectViews[view].side;
  float w = photoW * scale, h = photoH * scale;
  return ( SubjectCanvas ){ side, false, ( side - w ) / 2, ( side - h ) / 2, w, h };
}

// `centre` in the middle, but without showing grey the photo could fill
static inline float subjectWindowOffset( float centre, float drawn, float side )
{
  if ( drawn <= side ) return ( side - drawn ) / 2;
  return subjectClamp( side / 2 - centre * drawn, side - drawn, 0 );
}

// The first window is mirrored, so it isn't a near copy of an earlier view
static inline SubjectCanvas subjectWindowCanvas( int window, SubjectBox box, float photoW, float photoH )
{
  float side     = SUBJECT_WINDOW_SIDE;
  float longest  = fmaxf( photoW, photoH );
  float boxShare = fmaxf( ( box.x2 - box.x1 ) * photoW, ( box.y2 - box.y1 ) * photoH ) / longest;
  float edge     = fminf( SUBJECT_WINDOW_MAX_EDGE,
                          fmaxf( side, SUBJECT_WINDOW_FILL * side / fmaxf( boxShare, 0.001f ) ) );
  float w = photoW * edge / longest, h = photoH * edge / longest;
  return ( SubjectCanvas ){
    SUBJECT_WINDOW_SIDE, window == 0,
    subjectWindowOffset( ( box.x1 + box.x2 ) / 2, w, side ),
    subjectWindowOffset( ( box.y1 + box.y2 ) / 2, h, side ), w, h,
  };
}

static inline float subjectIOU( SubjectBox a, SubjectBox b )
{
  float w = fminf( a.x2, b.x2 ) - fmaxf( a.x1, b.x1 );
  float h = fminf( a.y2, b.y2 ) - fmaxf( a.y1, b.y1 );
  if ( w <= 0 || h <= 0 ) return 0;
  float all = ( a.x2 - a.x1 ) * ( a.y2 - a.y1 ) + ( b.x2 - b.x1 ) * ( b.y2 - b.y1 ) - w * h;
  return all > 0 ? w * h / all : 0;
}

static int subjectByConfidence( const void *a, const void *b )
{
  float ca = ( (const SubjectBox *)a )->conf, cb = ( (const SubjectBox *)b )->conf;
  return ( cb > ca ) - ( cb < ca );
}

// One anchor per cell at strides 8, 16 and 32
static inline int subjectAnchorCount( int side )
{
  return ( side / 8 ) * ( side / 8 ) + ( side / 16 ) * ( side / 16 ) + ( side / 32 ) * ( side / 32 );
}

// The model's output for a canvas ([5 × anchors]: cx, cy, w, h, score) as up to
// SUBJECT_MAX_DETS boxes on the photo, best first. Returns how many.
static inline int subjectDecode( const float *out, SubjectCanvas canvas, SubjectBox *boxes )
{
  int         anchors = subjectAnchorCount( canvas.side ), found = 0, kept = 0;
  SubjectBox *all     = (SubjectBox *)malloc( (size_t)anchors * sizeof( SubjectBox ) );
  if ( !all ) return 0;
  for ( int i = 0; i < anchors; i++ ) {
    float conf = out[4 * anchors + i];
    if ( !( conf >= SUBJECT_CONF_THRESH ) ) continue;
    float cx = out[i], cy = out[anchors + i];
    float w = out[2 * anchors + i], h = out[3 * anchors + i];
    if ( canvas.mirrored ) cx = canvas.side - cx;
    all[found++] = ( SubjectBox ){ cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2, conf };
  }
  qsort( all, (size_t)found, sizeof( SubjectBox ), subjectByConfidence );
  for ( int i = 0; i < found && kept < SUBJECT_MAX_DETS; i++ ) {
    if ( all[i].conf <= 0 ) continue;  // overlaps a better one
    SubjectBox b = all[i];
    for ( int k = i + 1; k < found; k++ ) {
      if ( subjectIOU( b, all[k] ) > SUBJECT_NMS_IOU ) all[k].conf = 0;
    }
    // Trimmed to the photo: a box can run off it, or off a zoomed-in canvas
    float x1 = subjectClamp( ( b.x1 - canvas.left ) / canvas.width, 0, 1 );
    float x2 = subjectClamp( ( b.x2 - canvas.left ) / canvas.width, 0, 1 );
    float y1 = subjectClamp( ( b.y1 - canvas.top ) / canvas.height, 0, 1 );
    float y2 = subjectClamp( ( b.y2 - canvas.top ) / canvas.height, 0, 1 );
    boxes[kept++] = ( SubjectBox ){ x1, y1, fmaxf( x2, x1 + 0.01f ), fmaxf( y2, y1 + 0.01f ), b.conf };
  }
  free( all );
  return kept;
}

static inline SubjectBox subjectAdd( SubjectBox sum, SubjectBox b )
{
  return ( SubjectBox ){ sum.x1 + b.x1 * b.conf, sum.y1 + b.y1 * b.conf,
                         sum.x2 + b.x2 * b.conf, sum.y2 + b.y2 * b.conf, sum.conf + b.conf };
}

static inline SubjectBox subjectMean( SubjectBox sum, float conf )
{
  return ( SubjectBox ){ sum.x1 / sum.conf, sum.y1 / sum.conf, sum.x2 / sum.conf, sum.y2 / sum.conf, conf };
}

// Weighted box fusion of the boxes from `runs` runs of the model, which this
// sorts: in descending confidence, each joins the first cluster whose mean it
// overlaps by SUBJECT_FUSION_IOU. A cluster's confidence is its members' sum
// over the number of runs, so a box only one run found keeps a fraction of its
// own. The best cluster is then averaged again from only the boxes close to it:
// the looser ones helped it win, but they blur its edges. Writes the clusters,
// best first (at most `count`), and returns how many.
static inline int subjectFuse( SubjectBox *boxes, int count, int runs, SubjectBox *fused )
{
  SubjectBox sums[SUBJECT_MAX_BOXES];
  int        clusters = 0;
  qsort( boxes, (size_t)count, sizeof( SubjectBox ), subjectByConfidence );
  for ( int i = 0; i < count; i++ ) {
    int c = 0;
    while ( c < clusters && subjectIOU( fused[c], boxes[i] ) < SUBJECT_FUSION_IOU ) c++;
    if ( c == clusters ) sums[clusters++] = ( SubjectBox ){ 0, 0, 0, 0, 0 };
    sums[c]  = subjectAdd( sums[c], boxes[i] );
    fused[c] = subjectMean( sums[c], sums[c].conf / runs );
  }
  if ( clusters == 0 ) return 0;
  qsort( fused, (size_t)clusters, sizeof( SubjectBox ), subjectByConfidence );
  SubjectBox tight = { 0, 0, 0, 0, 0 };
  for ( int i = 0; i < count; i++ ) {
    if ( subjectIOU( fused[0], boxes[i] ) >= SUBJECT_REFINE_IOU ) tight = subjectAdd( tight, boxes[i] );
  }
  if ( tight.conf > 0 ) fused[0] = subjectMean( tight, fused[0].conf );
  return clusters;
}

// Runs the model on a canvas, writing up to SUBJECT_MAX_DETS boxes
typedef int ( *SubjectRun )( void *context, SubjectCanvas canvas, SubjectBox *boxes );

static inline void subjectWeigh( SubjectBox *boxes, int count, float weight )
{
  for ( int i = 0; i < count; i++ ) boxes[i].conf *= weight;
}

// The subject of a photo. Returns false when nothing is found.
static inline bool subjectDetect( float photoW, float photoH, SubjectRun run, void *context, SubjectBox *subject )
{
  SubjectBox boxes[SUBJECT_MAX_BOXES], fused[SUBJECT_MAX_BOXES], aims[SUBJECT_WINDOWS];
  int        counts[SUBJECT_FIXED_VIEWS], count = 0, runs = 0;
  for ( ; runs < SUBJECT_FIXED_VIEWS; runs++ ) {
    counts[runs] = run( context, subjectViewCanvas( runs, photoW, photoH ), boxes + count );
    count += counts[runs];
  }
  // Windows are aimed before the weights apply: the zoom-in is the best at
  // finding small subjects, if not at framing large ones. Fusing sorts the
  // boxes, so it gets a copy.
  SubjectBox unweighted[SUBJECT_MAX_BOXES];
  for ( int i = 0; i < count; i++ ) unweighted[i] = boxes[i];
  int clusters = subjectFuse( unweighted, count, runs, fused );
  if ( clusters == 0 ) return false;
  int windows = clusters < SUBJECT_WINDOWS ? clusters : SUBJECT_WINDOWS;
  for ( int w = 0; w < windows; w++ ) aims[w] = fused[w];

  for ( int v = 0, first = 0; v < SUBJECT_FIXED_VIEWS; first += counts[v++] ) {
    subjectWeigh( boxes + first, counts[v], kSubjectViews[v].weight );
  }
  subjectFuse( boxes, count, runs, fused );
  for ( int w = 0; w < windows && fused[0].conf < kSubjectWindowBelow[w]; w++ ) {
    int found = run( context, subjectWindowCanvas( w, aims[w], photoW, photoH ), boxes + count );
    subjectWeigh( boxes + count, found, kSubjectWindowWeights[w] );
    count += found;
    subjectFuse( boxes, count, ++runs, fused );
  }
  *subject = fused[0];
  return true;
}

#endif
