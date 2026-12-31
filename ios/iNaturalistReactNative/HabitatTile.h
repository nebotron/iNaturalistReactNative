// Scores how well the land cover and terrain at each pixel suit a species: the detail
// drawn on a predicted range once the map is zoomed in. Plain C with no
// dependencies, because scripts/species_range/habitat_features.py compiles it too:
// the weights are fitted to exactly what the app computes.
//
// The score is a weighted sum of what's at the pixel (one of 11 land cover
// classes), how far it is from the water's edge, what share of the surroundings
// each of 8 kinds of land cover takes up, how far its yearly mean temperature is
// from the species' usual one, how steep it is, and whether it's on a ridge or in
// a valley.

#pragma once

#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define HABITAT_CLASSES 11
#define HABITAT_KNOTS 6
#define HABITAT_AROUND 8
#define HABITAT_COVER_FEATURES ( HABITAT_CLASSES + HABITAT_KNOTS + HABITAT_AROUND )
#define HABITAT_TERRAIN_FEATURES 4
#define HABITAT_FEATURES ( HABITAT_COVER_FEATURES + HABITAT_TERRAIN_FEATURES )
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
  memset( out, 0, sizeof( float ) * HABITAT_COVER_FEATURES );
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

// Elevation comes as Web Mercator tiles of this zoom level, 256 pixels square.
// Always the same one, since slopes depend on the size of the pixels.
#define HABITAT_GROUND_ZOOM 10
#define HABITAT_GROUND 256
#define HABITAT_RIDGE_M 1000.0f
// Air cools by this much a meter up, in degrees C
#define HABITAT_LAPSE 0.0065f

typedef struct {
  float *height; // meters
  float *slope; // rise over run
  float *ridge; // meters above the mean of the surroundings
} HabitatGround;

static void habitatGroundFree( HabitatGround *ground ) {
  free( ground->height );
  ground->height = ground->slope = ground->ridge = NULL;
}

static double habitatMetersPerPixel( int z, int y ) {
  double middle = atan( sinh( M_PI * ( 1 - 2 * ( y + 0.5 ) / ldexp( 1, z ) ) ) );
  return 40075016.686 * cos( middle ) / ldexp( 256, z );
}

// A height past the tile's edge, taking the ground to go on as it does inside,
// so a slope that crosses the edge isn't mistaken for a ridge
static float habitatHeightPast( const float *height, int x, int y ) {
  const int last = HABITAT_GROUND - 1;
  int cx = x < 0 ? 0 : x > last ? last : x;
  int cy = y < 0 ? 0 : y > last ? last : y;
  if ( cx == x && cy == y ) return height[y * HABITAT_GROUND + x];
  return 2 * height[cy * HABITAT_GROUND + cx]
    - height[( 2 * cy - y ) * HABITAT_GROUND + 2 * cx - x];
}

// `rgb` is an elevation tile's pixels: meters are red * 256 + green + blue / 256
// - 32768. `row` is the tile's, from the north. Returns 0 without memory.
static int habitatPrepareGround( HabitatGround *ground, const uint8_t *rgb, int row ) {
  const int n = HABITAT_GROUND;
  const size_t count = (size_t)n * n;
  float meters = (float)habitatMetersPerPixel( HABITAT_GROUND_ZOOM, row );
  int radius = (int)lroundf( HABITAT_RIDGE_M / meters );
  radius = radius < 1 ? 1 : radius > 100 ? 100 : radius;
  int wide = n + 2 * radius;
  double *sums = (double *)calloc( ( (size_t)wide + 1 ) * ( (size_t)wide + 1 ), sizeof( double ) );
  ground->height = (float *)calloc( count * 3, sizeof( float ) );
  if ( !sums || !ground->height ) {
    free( sums );
    habitatGroundFree( ground );
    return 0;
  }
  float *height = ground->height;
  ground->slope = height + count;
  ground->ridge = height + count * 2;
  for ( size_t i = 0; i < count; i++ ) {
    float h = rgb[i * 3] * 256.0f + rgb[i * 3 + 1] + rgb[i * 3 + 2] / 256.0f - 32768.0f;
    height[i] = h < -10 ? -10 : h; // not the sea floor
  }
  for ( int y = 0; y < wide; y++ ) {
    double along = 0;
    for ( int x = 0; x < wide; x++ ) {
      along += habitatHeightPast( height, x - radius, y - radius );
      sums[( y + 1 ) * ( wide + 1 ) + x + 1] = sums[y * ( wide + 1 ) + x + 1] + along;
    }
  }
  int side = 2 * radius + 1;
  for ( int y = 0; y < n; y++ ) {
    for ( int x = 0; x < n; x++ ) {
      float around[9];
      for ( int i = 0; i < 9; i++ ) {
        around[i] = habitatHeightPast( height, x + i % 3 - 1, y + i / 3 - 1 );
      }
      float across = around[2] + 2 * around[5] + around[8] - around[0] - 2 * around[3] - around[6];
      float down = around[6] + 2 * around[7] + around[8] - around[0] - 2 * around[1] - around[2];
      size_t i = (size_t)y * n + x;
      ground->slope[i] = hypotf( across, down ) / ( 8 * meters );
      const double *top = sums + (size_t)y * ( wide + 1 ) + x;
      const double *bottom = top + (size_t)side * ( wide + 1 );
      double mean = ( bottom[side] - bottom[0] - top[side] + top[0] ) / ( (double)side * side );
      ground->ridge[i] = (float)( height[i] - mean );
    }
  }
  free( sums );
  return 1;
}

// Height, slope and ridge at a point, in pixels from the tile's top left,
// smoothed between pixel centers
static void habitatGroundAt( const HabitatGround *ground, float x, float y, float *out ) {
  const float last = HABITAT_GROUND - 1.001f;
  x = fminf( fmaxf( x - 0.5f, 0 ), last );
  y = fminf( fmaxf( y - 0.5f, 0 ), last );
  int i = (int)x, j = (int)y;
  float a = x - i, b = y - j;
  const float *layers[3] = { ground->height, ground->slope, ground->ridge };
  for ( int k = 0; k < 3; k++ ) {
    const float *at = layers[k] + (size_t)j * HABITAT_GROUND + i;
    out[k] = ( at[0] * ( 1 - a ) + at[1] * a ) * ( 1 - b )
      + ( at[HABITAT_GROUND] * ( 1 - a ) + at[HABITAT_GROUND + 1] * a ) * b;
  }
}

// The last features, from habitatGroundAt's numbers, the yearly mean temperature
// it would have at sea level, and the species' usual one
static void habitatTerrainFeatures(
  const float *ground, float seaLevel, float usual, float *out
) {
  float warmer = ( seaLevel - HABITAT_LAPSE * ground[0] - usual ) / 5;
  warmer = fminf( fmaxf( warmer, -3 ), 3 );
  out[0] = warmer;
  out[1] = warmer * warmer;
  out[2] = 3 * fminf( ground[1], 1 );
  out[3] = fminf( fmaxf( ground[2] / 100, -3 ), 3 );
}

// Undoes a PNG's row filters: `rows` are its inflated bytes, a filter type then
// a row of 3-byte pixels. Returns 0 for a type that doesn't exist.
static int habitatUnfilter( const uint8_t *rows, uint8_t *rgb ) {
  const int stride = HABITAT_GROUND * 3;
  for ( int y = 0; y < HABITAT_GROUND; y++ ) {
    const uint8_t *in = rows + (size_t)y * ( stride + 1 );
    uint8_t *out = rgb + (size_t)y * stride;
    int filter = in[0];
    if ( filter > 4 ) return 0;
    for ( int i = 0; i < stride; i++ ) {
      int left = i >= 3 ? out[i - 3] : 0;
      int up = y > 0 ? out[i - stride] : 0;
      int corner = i >= 3 && y > 0 ? out[i - stride - 3] : 0;
      int guess = 0;
      if ( filter == 1 ) guess = left;
      if ( filter == 2 ) guess = up;
      if ( filter == 3 ) guess = ( left + up ) / 2;
      if ( filter == 4 ) {
        int toLeft = abs( up - corner ), toUp = abs( left - corner );
        int toCorner = abs( left + up - 2 * corner );
        guess = toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
      }
      out[i] = (uint8_t)( in[i + 1] + guess );
    }
  }
  return 1;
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
  double meters = habitatMetersPerPixel( z, y );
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

// What a tile is drawn for
typedef struct {
  float weights[HABITAT_FEATURES];
  float usual; // the species' usual yearly mean temperature, degrees C
  // The temperature at sea level at the tile's corners: NW, NE, SW, SE
  float seaLevel[4];
  uint8_t range[16]; // the 4 x 4 pixels of the range around the tile, 0 or 1
  float u, v, span; // the tile's top left in those pixels, and how many wide it is
} HabitatRequest;

// Fills `alpha` with HABITAT_TILE squared bytes: how much to shade each pixel of
// tile z/x/y, 0 to 255. `codes` are the pixels of its plan, with this `pad`, in
// WorldCover's codes, and are overwritten. `rgb` is the elevation tile it's in.
// Returns -1 without memory, else whether any is shaded.
static int habitatDrawTile(
  const HabitatRequest *request, int z, int x, int y, int pad, float metersPerPixel,
  uint8_t *codes, const uint8_t *rgb, uint8_t *alpha
) {
  int size = HABITAT_TILE + 2 * pad;
  size_t count = (size_t)size * size;
  for ( size_t i = 0; i < count; i++ ) codes[i] = habitatClass( codes[i] );
  int deeper = z - HABITAT_GROUND_ZOOM;
  HabitatLand map;
  HabitatGround ground;
  if ( deeper < 0 || !habitatPrepare( &map, codes, size, size, metersPerPixel ) ) return -1;
  if ( !habitatPrepareGround( &ground, rgb, y >> deeper ) ) {
    habitatFree( &map );
    return -1;
  }
  const int perGround = 1 << deeper;
  const float *corner = request->seaLevel;
  int any = 0;
  for ( int row = 0; row < HABITAT_TILE; row++ ) {
    float down = ( row + 0.5f ) / HABITAT_TILE;
    for ( int column = 0; column < HABITAT_TILE; column++ ) {
      float across = ( column + 0.5f ) / HABITAT_TILE;
      float inRange = habitatRangeAt(
        request->range, request->u + request->span * across, request->v + request->span * down
      );
      float shade = 0;
      if ( inRange >= 0.25f ) {
        float features[HABITAT_FEATURES], terrain[3];
        habitatFeaturesAt( &map, column + pad, row + pad, features );
        habitatGroundAt(
          &ground, ( x % perGround + across ) * HABITAT_GROUND / perGround,
          ( y % perGround + down ) * HABITAT_GROUND / perGround, terrain
        );
        float seaLevel = ( corner[0] * ( 1 - across ) + corner[1] * across ) * ( 1 - down )
          + ( corner[2] * ( 1 - across ) + corner[3] * across ) * down;
        habitatTerrainFeatures(
          terrain, seaLevel, request->usual, features + HABITAT_COVER_FEATURES
        );
        float score = 0;
        for ( int j = 0; j < HABITAT_FEATURES; j++ ) score += features[j] * request->weights[j];
        // Fades over a narrow band of scores around the cut-off, for soft edges
        shade = score * 2 + 0.5f;
      }
      uint8_t a = (uint8_t)lroundf( 255 * fminf( fmaxf( shade, 0 ), 1 ) );
      if ( a ) any = 1;
      alpha[row * HABITAT_TILE + column] = a;
    }
  }
  habitatFree( &map );
  habitatGroundFree( &ground );
  return any;
}

// The score's cut-off is 0, so a place suits a species if it scores above that.
// Every other pixel across and down is enough to tell how much of a place does.
#define HABITAT_SHARE_STEP 2

// Fills `shares` with how much of a circle in tile z/x/y suits each of `species`
// species, 0 to 1. `weights` holds HABITAT_FEATURES numbers for each, then its
// usual temperature. The circle is (across, down) from the tile's top left, as
// shares of its width, and what's past the tile's edge is left out. `codes`,
// `pad`, `rgb` and `seaLevel` are as for habitatDrawTile. Returns 0 without memory.
static int habitatSuitedShares(
  const float *weights, int species, int z, int x, int y, const float *seaLevel,
  float across, float down, float radiusMeters, int pad, float metersPerPixel,
  uint8_t *codes, const uint8_t *rgb, float *shares
) {
  int size = HABITAT_TILE + 2 * pad;
  size_t count = (size_t)size * size;
  for ( size_t i = 0; i < count; i++ ) codes[i] = habitatClass( codes[i] );
  int deeper = z - HABITAT_GROUND_ZOOM;
  HabitatLand map;
  HabitatGround ground;
  if ( deeper < 0 || !habitatPrepare( &map, codes, size, size, metersPerPixel ) ) return 0;
  if ( !habitatPrepareGround( &ground, rgb, y >> deeper ) ) {
    habitatFree( &map );
    return 0;
  }
  const int perGround = 1 << deeper;
  float middleX = fminf( fmaxf( across, 0 ), 1 ) * HABITAT_TILE;
  float middleY = fminf( fmaxf( down, 0 ), 1 ) * HABITAT_TILE;
  // Never so small that it falls between the pixels looked at
  float radius = fmaxf( radiusMeters / metersPerPixel, 2 * HABITAT_SHARE_STEP );
  int looked = 0;
  for ( int k = 0; k < species; k++ ) shares[k] = 0;
  for ( int row = 0; row < HABITAT_TILE; row += HABITAT_SHARE_STEP ) {
    for ( int column = 0; column < HABITAT_TILE; column += HABITAT_SHARE_STEP ) {
      if ( hypotf( column + 0.5f - middleX, row + 0.5f - middleY ) > radius ) continue;
      looked++;
      float right = ( column + 0.5f ) / HABITAT_TILE, below = ( row + 0.5f ) / HABITAT_TILE;
      float features[HABITAT_FEATURES], terrain[3];
      habitatFeaturesAt( &map, column + pad, row + pad, features );
      habitatGroundAt(
        &ground, ( x % perGround + right ) * HABITAT_GROUND / perGround,
        ( y % perGround + below ) * HABITAT_GROUND / perGround, terrain
      );
      float here = ( seaLevel[0] * ( 1 - right ) + seaLevel[1] * right ) * ( 1 - below )
        + ( seaLevel[2] * ( 1 - right ) + seaLevel[3] * right ) * below;
      for ( int k = 0; k < species; k++ ) {
        const float *w = weights + (size_t)k * ( HABITAT_FEATURES + 1 );
        habitatTerrainFeatures(
          terrain, here, w[HABITAT_FEATURES], features + HABITAT_COVER_FEATURES
        );
        float score = 0;
        for ( int j = 0; j < HABITAT_FEATURES; j++ ) score += features[j] * w[j];
        if ( score > 0 ) shares[k]++;
      }
    }
  }
  for ( int k = 0; k < species; k++ ) shares[k] /= looked;
  habitatFree( &map );
  habitatGroundFree( &ground );
  return 1;
}
