// Scores how well each pixel of a land cover map suits a species: the detail
// drawn on a predicted range once the map is zoomed in. Plain C with no
// dependencies, because scripts/species_range/habitat_features.py compiles it too:
// the weights are fitted to exactly what the app computes.
//
// The score is a weighted sum of what's at the pixel (one of 11 land cover
// classes), how far it is from the water's edge, and what share of the
// surroundings each of 8 kinds of land cover takes up.

#pragma once

#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define HABITAT_CLASSES 11
#define HABITAT_KNOTS 6
#define HABITAT_AROUND 8
#define HABITAT_FEATURES ( HABITAT_CLASSES + HABITAT_KNOTS + HABITAT_AROUND )
// Pixels this far outside the ones scored affect them, in meters
#define HABITAT_MARGIN_M 1000.0f
#define HABITAT_AROUND_M 500.0f
#define HABITAT_WATER 7

// Meters from the water's edge, negative on water. The score is linear between
// these and level past the ends.
static const float habitatKnots[HABITAT_KNOTS] = { -1000, -300, -75, 75, 300, 1000 };

// ESA WorldCover's codes, in order: trees, shrubs, grass, crops, built-up,
// bare, snow, water, wetland, mangroves, moss. It has no data out at sea.
static inline uint8_t habitatClass( uint8_t code ) {
  if ( code == 95 ) return 9;
  if ( code == 100 ) return 10;
  if ( code >= 10 && code <= 90 ) return code / 10 - 1;
  return HABITAT_WATER;
}

// Which of the shares a class counts toward, or -1: mangroves count as trees
static inline int habitatAroundIndex( uint8_t cls ) {
  static const int8_t index[HABITAT_CLASSES] = { 0, 1, 2, 3, 4, 5, -1, 6, 7, 0, -1 };
  return index[cls];
}

typedef struct {
  int width, height;
  float metersPerPixel;
  const uint8_t *classes;
  float *edge; // meters from the water's edge, negative on water
  uint32_t *sums; // summed-area tables, HABITAT_AROUND numbers per corner
} HabitatLand;

static void habitatFree( HabitatLand *map ) {
  free( map->edge );
  free( map->sums );
  map->edge = NULL;
  map->sums = NULL;
}

// Pixels to the nearest one where ( class is water ) == water, up to `cap`:
// down each column, then along each row the lowest of the parabolas those give
static int habitatDistance(
  const uint8_t *classes, int width, int height, int water, float cap, float *out
) {
  int *at = (int *)malloc( sizeof( int ) * (size_t)width );
  float *from = (float *)malloc( sizeof( float ) * ( (size_t)width + 1 ) );
  float *line = (float *)malloc( sizeof( float ) * (size_t)width );
  if ( !at || !from || !line ) {
    free( at );
    free( from );
    free( line );
    return 0;
  }
  for ( int x = 0; x < width; x++ ) {
    float d = cap;
    for ( int y = 0; y < height; y++ ) {
      size_t i = (size_t)y * width + x;
      d = ( classes[i] == HABITAT_WATER ) == water ? 0 : fminf( d + 1, cap );
      out[i] = d;
    }
    d = cap;
    for ( int y = height - 1; y >= 0; y-- ) {
      size_t i = (size_t)y * width + x;
      d = fminf( d + 1, out[i] );
      out[i] = d;
    }
  }
  for ( int y = 0; y < height; y++ ) {
    float *row = out + (size_t)y * width;
    for ( int x = 0; x < width; x++ ) line[x] = row[x] * row[x];
    int k = 0;
    at[0] = 0;
    from[0] = -INFINITY;
    from[1] = INFINITY;
    for ( int x = 1; x < width; x++ ) {
      float s;
      for ( ;; ) {
        int v = at[k];
        s = ( ( line[x] + (float)x * x ) - ( line[v] + (float)v * v ) ) / ( 2.0f * ( x - v ) );
        if ( s > from[k] || k == 0 ) break;
        k--;
      }
      if ( s <= from[k] ) {
        at[k] = x;
      } else {
        k++;
        at[k] = x;
        from[k] = s;
      }
      from[k + 1] = INFINITY;
    }
    k = 0;
    for ( int x = 0; x < width; x++ ) {
      while ( from[k + 1] < x ) k++;
      float dx = (float)( x - at[k] );
      row[x] = fminf( sqrtf( dx * dx + line[at[k]] ), cap );
    }
  }
  free( at );
  free( from );
  free( line );
  return 1;
}

// `classes` holds habitatClass values and has to outlive the map. Returns 0 if
// there's no memory for it.
static int habitatPrepare(
  HabitatLand *map, const uint8_t *classes, int width, int height, float metersPerPixel
) {
  size_t count = (size_t)width * height;
  size_t stride = ( (size_t)width + 1 ) * HABITAT_AROUND;
  map->width = width;
  map->height = height;
  map->metersPerPixel = metersPerPixel;
  map->classes = classes;
  map->edge = (float *)malloc( sizeof( float ) * count );
  map->sums = (uint32_t *)calloc( stride * ( (size_t)height + 1 ), sizeof( uint32_t ) );
  float *toLand = (float *)malloc( sizeof( float ) * count );
  float cap = HABITAT_MARGIN_M / metersPerPixel;
  if ( !map->edge || !map->sums || !toLand
    || !habitatDistance( classes, width, height, 1, cap, map->edge )
    || !habitatDistance( classes, width, height, 0, cap, toLand ) ) {
    free( toLand );
    habitatFree( map );
    return 0;
  }
  // Half a pixel less, as the edge runs between the two pixels
  for ( size_t i = 0; i < count; i++ ) {
    map->edge[i] = classes[i] == HABITAT_WATER
      ? ( 0.5f - toLand[i] ) * metersPerPixel
      : ( map->edge[i] - 0.5f ) * metersPerPixel;
  }
  free( toLand );
  for ( int y = 0; y < height; y++ ) {
    uint32_t row[HABITAT_AROUND] = { 0 };
    const uint32_t *above = map->sums + stride * y + HABITAT_AROUND;
    uint32_t *here = map->sums + stride * ( y + 1 ) + HABITAT_AROUND;
    for ( int x = 0; x < width; x++, above += HABITAT_AROUND, here += HABITAT_AROUND ) {
      int k = habitatAroundIndex( classes[(size_t)y * width + x] );
      if ( k >= 0 ) row[k]++;
      for ( int j = 0; j < HABITAT_AROUND; j++ ) here[j] = above[j] + row[j];
    }
  }
  return 1;
}

static void habitatFeaturesAt( const HabitatLand *map, int x, int y, float *out ) {
  memset( out, 0, sizeof( float ) * HABITAT_FEATURES );
  size_t i = (size_t)y * map->width + x;
  out[map->classes[i]] = 1;

  float *knots = out + HABITAT_CLASSES;
  float edge = map->edge[i];
  if ( edge <= habitatKnots[0] ) {
    knots[0] = 1;
  } else if ( edge >= habitatKnots[HABITAT_KNOTS - 1] ) {
    knots[HABITAT_KNOTS - 1] = 1;
  } else {
    int k = 0;
    while ( edge > habitatKnots[k + 1] ) k++;
    float part = ( edge - habitatKnots[k] ) / ( habitatKnots[k + 1] - habitatKnots[k] );
    knots[k] = 1 - part;
    knots[k + 1] = part;
  }

  int radius = (int)lroundf( HABITAT_AROUND_M / map->metersPerPixel );
  int left = x - radius < 0 ? 0 : x - radius;
  int top = y - radius < 0 ? 0 : y - radius;
  int right = x + radius + 1 > map->width ? map->width : x + radius + 1;
  int bottom = y + radius + 1 > map->height ? map->height : y + radius + 1;
  size_t stride = (size_t)map->width + 1;
  const uint32_t *a = map->sums + ( stride * top + left ) * HABITAT_AROUND;
  const uint32_t *b = map->sums + ( stride * top + right ) * HABITAT_AROUND;
  const uint32_t *c = map->sums + ( stride * bottom + left ) * HABITAT_AROUND;
  const uint32_t *d = map->sums + ( stride * bottom + right ) * HABITAT_AROUND;
  float area = (float)( right - left ) * ( bottom - top );
  for ( int j = 0; j < HABITAT_AROUND; j++ ) {
    out[HABITAT_CLASSES + HABITAT_KNOTS + j] = (float)( d[j] - b[j] - c[j] + a[j] ) / area;
  }
}

static float habitatScoreAt( const HabitatLand *map, int x, int y, const float *weights ) {
  float features[HABITAT_FEATURES];
  habitatFeaturesAt( map, x, y, features );
  float score = 0;
  for ( int j = 0; j < HABITAT_FEATURES; j++ ) score += features[j] * weights[j];
  return score;
}

// Where a map tile gets its land cover. WorldCover comes as 3 degree cells of
// 36000 pixels square, numbered here from 180 W and 90 N, each also stored at a
// half, a quarter and so on of the size (`level` 1, 2...), all in blocks of
// 1024 pixels.
#define HABITAT_TILE 256
#define HABITAT_CELL_DEGREES 3
#define HABITAT_CELL_PIXELS 36000
#define HABITAT_BLOCK 1024
#define HABITAT_MAX_LEVEL 3

typedef struct {
  int level;
  int pad; // pixels around the tile that its scores depend on
  int size; // of the padded square, in pixels
  float metersPerPixel;
  int *column, *row; // each pixel's place in the level, from 180 W and 90 N
} HabitatPlan;

static void habitatPlanFree( HabitatPlan *plan ) {
  free( plan->column );
  free( plan->row );
  plan->column = NULL;
  plan->row = NULL;
}

// Plans Web Mercator tile z/x/y. Returns 0 if there's no memory for it.
static int habitatPlanTile( HabitatPlan *plan, int z, int x, int y ) {
  double world = ldexp( HABITAT_TILE, z );
  double middle = atan( sinh( M_PI * ( 1 - 2 * ( y + 0.5 ) * HABITAT_TILE / world ) ) );
  double meters = 40075016.686 * cos( middle ) / world;
  double finest = 111320.0 * HABITAT_CELL_DEGREES / HABITAT_CELL_PIXELS;
  int level = (int)floor( log2( meters / finest ) );
  plan->level = level < 0 ? 0 : level > HABITAT_MAX_LEVEL ? HABITAT_MAX_LEVEL : level;
  plan->metersPerPixel = (float)meters;
  plan->pad = (int)ceil( HABITAT_MARGIN_M / meters ) + 1;
  plan->size = HABITAT_TILE + 2 * plan->pad;
  plan->column = (int *)calloc( (size_t)plan->size, sizeof( int ) );
  plan->row = (int *)calloc( (size_t)plan->size, sizeof( int ) );
  if ( !plan->column || !plan->row ) {
    habitatPlanFree( plan );
    return 0;
  }
  int perCell = HABITAT_CELL_PIXELS >> plan->level;
  int columns = perCell * ( 360 / HABITAT_CELL_DEGREES );
  int rows = perCell * ( 180 / HABITAT_CELL_DEGREES );
  for ( int i = 0; i < plan->size; i++ ) {
    double across = ( (double)x * HABITAT_TILE + i - plan->pad + 0.5 ) / world;
    double down = ( (double)y * HABITAT_TILE + i - plan->pad + 0.5 ) / world;
    double latitude = atan( sinh( M_PI * ( 1 - 2 * down ) ) ) * 180 / M_PI;
    int column = (int)floor( across * columns ) % columns;
    int row = (int)floor( ( 90 - latitude ) / 180 * rows );
    plan->column[i] = column < 0 ? column + columns : column;
    plan->row[i] = row < 0 ? 0 : row >= rows ? rows - 1 : row;
  }
  return 1;
}

// How strongly the coarse range covers a point: `range` holds 4 x 4 of its
// pixels, 0 or 1, and (u, v) is the point among them. Smoothed between pixel
// centers, so the range's square edges don't show.
static inline float habitatRangeAt( const uint8_t *range, float u, float v ) {
  u = fminf( fmaxf( u - 0.5f, 0 ), 2.999f );
  v = fminf( fmaxf( v - 0.5f, 0 ), 2.999f );
  int i = (int)u, j = (int)v;
  float a = u - i, b = v - j;
  const uint8_t *r = range + j * 4 + i;
  return ( r[0] * ( 1 - a ) + r[1] * a ) * ( 1 - b ) + ( r[4] * ( 1 - a ) + r[5] * a ) * b;
}

// Fills `alpha` with HABITAT_TILE squared bytes: how much to shade each pixel,
// 0 to 255. `codes` are the pixels of the plan with this `pad`, in
// WorldCover's codes, and are overwritten. The tile's top left is at (u, v) in the range's 4 x 4 pixels and
// it's `span` of them wide. Returns -1 without memory, else whether any is shaded.
static int habitatDrawTile(
  int pad, float metersPerPixel, uint8_t *codes, const float *weights,
  const uint8_t *range, float u, float v, float span, uint8_t *alpha
) {
  int size = HABITAT_TILE + 2 * pad;
  size_t count = (size_t)size * size;
  for ( size_t i = 0; i < count; i++ ) codes[i] = habitatClass( codes[i] );
  HabitatLand map;
  if ( !habitatPrepare( &map, codes, size, size, metersPerPixel ) ) return -1;
  int any = 0;
  for ( int y = 0; y < HABITAT_TILE; y++ ) {
    for ( int x = 0; x < HABITAT_TILE; x++ ) {
      float inRange = habitatRangeAt(
        range, u + span * ( x + 0.5f ) / HABITAT_TILE, v + span * ( y + 0.5f ) / HABITAT_TILE
      );
      // Fades over a narrow band of scores around the cut-off, for soft edges
      float shade = inRange < 0.25f
        ? 0
        : habitatScoreAt( &map, x + pad, y + pad, weights ) * 2 + 0.5f;
      uint8_t a = (uint8_t)lroundf( 255 * fminf( fmaxf( shade, 0 ), 1 ) );
      if ( a ) any = 1;
      alpha[y * HABITAT_TILE + x] = a;
    }
  }
  habitatFree( &map );
  return any;
}
