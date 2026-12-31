// Tests HabitatTile.h: distances to the water's edge and shares of the
// surroundings against working them out pixel by pixel, where tiles get their
// land cover, slopes and ridges, and what ends up shaded. Plain C, so it also runs off a Mac:
//   clang -x c ios/tests/HabitatTileTest.m -I ios/iNaturalistReactNative -lm

#include <stdio.h>
#include <stdlib.h>

#include "HabitatTile.h"

static int failures = 0;

#define CHECK( cond, ... ) do { \
    if ( !( cond ) ) { \
      failures++; \
      fprintf( stderr, "FAIL %s:%d: ", __FILE__, __LINE__ ); \
      fprintf( stderr, __VA_ARGS__ ); \
      fprintf( stderr, "\n" ); \
    } \
  } while ( 0 )

static void testFeatures( int waterIn1000 )
{
  enum { W = 90, H = 70 };
  static uint8_t classes[W * H];
  const float meters = 40;
  srand( 1 );
  for ( int i = 0; i < W * H; i++ ) {
    classes[i] = rand( ) % 1000 < waterIn1000 ? HABITAT_WATER : rand( ) % 7;
  }
  HabitatLand map;
  if ( !habitatPrepare( &map, classes, W, H, meters ) ) abort( );
  int wrongEdge = 0, wrongShare = 0, wrongSum = 0;
  for ( int y = 0; y < H; y++ ) {
    for ( int x = 0; x < W; x++ ) {
      int water = classes[y * W + x] == HABITAT_WATER;
      float nearest = HABITAT_MARGIN_M / meters;
      int trees = 0, area = 0;
      int radius = (int)lroundf( HABITAT_AROUND_M / meters );
      for ( int j = 0; j < H; j++ ) {
        for ( int i = 0; i < W; i++ ) {
          uint8_t other = classes[j * W + i];
          if ( ( other == HABITAT_WATER ) != water ) {
            nearest = fminf( nearest, hypotf( (float)( i - x ), (float)( j - y ) ) );
          }
          if ( abs( i - x ) <= radius && abs( j - y ) <= radius ) {
            area++;
            if ( other == 0 ) trees++;
          }
        }
      }
      float edge = ( nearest - 0.5f ) * meters * ( water ? -1 : 1 );
      if ( fabsf( map.edge[y * W + x] - edge ) > 0.05f ) wrongEdge++;
      float f[HABITAT_COVER_FEATURES], sum = 0;
      habitatFeaturesAt( &map, x, y, f );
      if ( fabsf( f[HABITAT_CLASSES + HABITAT_KNOTS] - (float)trees / area ) > 1e-5f ) wrongShare++;
      for ( int k = 0; k < HABITAT_KNOTS; k++ ) sum += f[HABITAT_CLASSES + k];
      if ( fabsf( sum - 1 ) > 1e-5f || f[classes[y * W + x]] != 1 ) wrongSum++;
    }
  }
  CHECK( wrongEdge == 0, "%d wrong distances with %d in 1000 water", wrongEdge, waterIn1000 );
  CHECK( wrongShare == 0, "%d wrong shares", wrongShare );
  CHECK( wrongSum == 0, "%d wrong knots or classes", wrongSum );
  habitatFree( &map );
}

static void testPlan( void )
{
  HabitatPlan plan;
  // Tile 12/656/1430, whose top left is 122.3438 W, 47.6357 N
  if ( !habitatPlanTile( &plan, 12, 656, 1430 ) ) abort( );
  CHECK( plan.level == 1, "level %d", plan.level );
  CHECK( fabsf( plan.metersPerPixel - 25.8f ) < 0.1f, "%f m", plan.metersPerPixel );
  CHECK( plan.pad * plan.metersPerPixel >= HABITAT_MARGIN_M, "pad %d", plan.pad );
  // 6000 pixels a degree
  CHECK( abs( plan.column[plan.pad] - (int)( ( 180 - 122.34375 ) * 6000 ) ) <= 2, "column %d",
         plan.column[plan.pad] );
  CHECK( abs( plan.row[plan.pad] - (int)( ( 90 - 47.6357 ) * 6000 ) ) <= 4, "row %d",
         plan.row[plan.pad] );
  habitatPlanFree( &plan );
  // Around the date line, columns wrap
  if ( !habitatPlanTile( &plan, 10, 0, 500 ) ) abort( );
  int columns = ( HABITAT_CELL_PIXELS >> plan.level ) * 120;
  CHECK( plan.column[0] > columns - 100 && plan.column[0] < columns, "column %d", plan.column[0] );
  CHECK( plan.column[plan.pad] <= 1, "column %d", plan.column[plan.pad] );
  habitatPlanFree( &plan );
}

static void setHeight( uint8_t *rgb, int x, int y, float meters )
{
  uint8_t *at = rgb + ( y * HABITAT_GROUND + x ) * 3;
  int value = (int)lroundf( ( meters + 32768 ) * 256 );
  at[0] = value >> 16;
  at[1] = ( value >> 8 ) & 255;
  at[2] = value & 255;
}

static void testGround( void )
{
  uint8_t *rgb = calloc( HABITAT_GROUND * HABITAT_GROUND, 3 );
  if ( !rgb ) abort( );
  const int row = 357;
  const float meters = (float)habitatMetersPerPixel( HABITAT_GROUND_ZOOM, row );
  // An even slope, up 20 m a pixel to the east: no ridge or valley anywhere,
  // the edges included
  for ( int y = 0; y < HABITAT_GROUND; y++ ) {
    for ( int x = 0; x < HABITAT_GROUND; x++ ) setHeight( rgb, x, y, 100 + 20.0f * x );
  }
  HabitatGround ground;
  if ( !habitatPrepareGround( &ground, rgb, row ) ) abort( );
  float worstSlope = 0, worstRidge = 0;
  for ( int i = 0; i < HABITAT_GROUND * HABITAT_GROUND; i++ ) {
    worstSlope = fmaxf( worstSlope, fabsf( ground.slope[i] - 20 / meters ) );
    worstRidge = fmaxf( worstRidge, fabsf( ground.ridge[i] ) );
  }
  CHECK( worstSlope < 1e-4f && worstRidge < 0.02f, "slope off by %f, ridge %f", worstSlope,
         worstRidge );
  float at[3];
  habitatGroundAt( &ground, 11, 50, at );
  CHECK( fabsf( at[0] - 310 ) < 0.01f, "height %f between pixels", at[0] );
  habitatGroundAt( &ground, 256, 256, at );
  CHECK( fabsf( at[0] - 5200 ) < 0.1f, "height %f at the corner", at[0] );
  habitatGroundFree( &ground );

  // A ridge down the middle stands above its surroundings, and the sea floor is level
  for ( int y = 0; y < HABITAT_GROUND; y++ ) {
    for ( int x = 0; x < HABITAT_GROUND; x++ ) {
      setHeight( rgb, x, y, x < 60 ? -3000 : 1000 - 10.0f * abs( x - 128 ) );
    }
  }
  if ( !habitatPrepareGround( &ground, rgb, row ) ) abort( );
  const int line = 100 * HABITAT_GROUND;
  CHECK( ground.ridge[line + 128] > 20 && fabsf( ground.ridge[line + 180] ) < 0.02f, "ridge %f, %f",
         ground.ridge[line + 128], ground.ridge[line + 180] );
  CHECK( ground.height[line] == -10 && ground.slope[line + 20] == 0, "sea at %f",
         ground.height[line] );
  habitatGroundFree( &ground );
  free( rgb );
}

// Every PNG row filter, in turn, undoes to the pixels it was made from
static void testUnfilter( void )
{
  const int stride = HABITAT_GROUND * 3;
  uint8_t *rgb = malloc( (size_t)stride * HABITAT_GROUND );
  uint8_t *rows = malloc( (size_t)( stride + 1 ) * HABITAT_GROUND );
  uint8_t *back = calloc( HABITAT_GROUND, (size_t)stride );
  if ( !rgb || !rows || !back ) abort( );
  srand( 2 );
  for ( int i = 0; i < stride * HABITAT_GROUND; i++ ) rgb[i] = (uint8_t)rand( );
  for ( int y = 0; y < HABITAT_GROUND; y++ ) {
    uint8_t *row = rows + y * ( stride + 1 );
    int filter = row[0] = (uint8_t)( y % 5 );
    for ( int i = 0; i < stride; i++ ) {
      const uint8_t *at = rgb + y * stride + i;
      int a = i >= 3 ? at[-3] : 0, b = y ? at[-stride] : 0;
      int c = i >= 3 && y ? at[-stride - 3] : 0;
      int p = a + b - c;
      int paeth = abs( p - a ) <= abs( p - b ) && abs( p - a ) <= abs( p - c )
        ? a
        : abs( p - b ) <= abs( p - c ) ? b : c;
      int guesses[5] = { 0, a, b, ( a + b ) / 2, paeth };
      row[i + 1] = (uint8_t)( *at - guesses[filter] );
    }
  }
  CHECK( habitatUnfilter( rows, back ), "refused" );
  CHECK( memcmp( rgb, back, (size_t)stride * HABITAT_GROUND ) == 0, "different pixels" );
  rows[0] = 5;
  CHECK( !habitatUnfilter( rows, back ), "took a filter that doesn't exist" );
  free( rgb );
  free( rows );
  free( back );
}

static void testDraw( void )
{
  // Water to the left of a north-south shore through the middle, trees to the right
  const int z = 12, x = 656, y = 1430, pad = 40, size = HABITAT_TILE + 2 * pad;
  const float meters = 26;
  HabitatRequest request;
  memset( &request, 0, sizeof( request ) );
  request.u = request.v = 1;
  request.span = 0.2f;
  // Suits within about 150 m of the water's edge, on either side
  static const float knots[HABITAT_KNOTS] = { -3, -3, 3, 3, -3, -3 };
  memcpy( request.weights + HABITAT_CLASSES, knots, sizeof( knots ) );
  uint8_t *codes = malloc( (size_t)size * size );
  uint8_t *alpha = malloc( HABITAT_TILE * HABITAT_TILE );
  uint8_t *rgb = calloc( HABITAT_GROUND * HABITAT_GROUND, 3 );
  if ( !codes || !alpha || !rgb ) abort( );
  const uint8_t *row = alpha + 100 * HABITAT_TILE;
  for ( int inRange = 1; inRange >= 0; inRange-- ) {
    memset( request.range, inRange, 16 );
    for ( int i = 0; i < size * size; i++ ) codes[i] = i % size < size / 2 ? 80 : 10;
    int any = habitatDrawTile( &request, z, x, y, pad, meters, codes, rgb, alpha );
    CHECK( any == inRange, "any %d", any );
    CHECK( row[128] == inRange * 255 && row[126] == inRange * 255, "shore %d", row[128] );
    CHECK( row[20] == 0 && row[236] == 0, "far from the shore %d %d", row[20], row[236] );
  }

  // All trees, for a species of the cold: 15 degrees at sea level, and it usually
  // lives at 2, so 2000 m up. The ground rises 40 m a pixel to the south, and
  // the tile is the third of four down its elevation tile, from 128 to 192.
  for ( int gy = 0; gy < HABITAT_GROUND; gy++ ) {
    for ( int gx = 0; gx < HABITAT_GROUND; gx++ ) {
      setHeight( rgb, gx, gy, 2000 + 40.0f * ( gy + 0.5f - 160 ) );
    }
  }
  memset( &request.weights, 0, sizeof( request.weights ) );
  memset( request.range, 1, 16 );
  request.usual = 2;
  for ( int i = 0; i < 4; i++ ) request.seaLevel[i] = 15;
  request.weights[0] = 1;
  request.weights[HABITAT_COVER_FEATURES + 1] = -4;
  memset( codes, 10, (size_t)size * size );
  int any = habitatDrawTile( &request, z, x, y, pad, meters, codes, rgb, alpha );
  CHECK( any == 1, "any %d", any );
  // Suits within 2.5 degrees, or 385 m, or 9.6 of its pixels, which are 4 of the tile's
  const uint8_t *middle = alpha + 40;
  CHECK( middle[128 * HABITAT_TILE] == 255, "at its height %d", middle[128 * HABITAT_TILE] );
  CHECK( middle[100 * HABITAT_TILE] > 128 && middle[156 * HABITAT_TILE] > 128, "near it" );
  CHECK( middle[60 * HABITAT_TILE] == 0 && middle[196 * HABITAT_TILE] == 0, "too low or high" );

  // Codes 0 (no data, at sea) count as water
  CHECK( habitatClass( 0 ) == HABITAT_WATER && habitatClass( 80 ) == HABITAT_WATER, "water" );
  CHECK( habitatClass( 95 ) == 9 && habitatClass( 100 ) == 10 && habitatClass( 90 ) == 8, "codes" );
  free( codes );
  free( alpha );
  free( rgb );
}

static void testSuitedShares( void )
{
  // Water to the left of the middle, trees to the right, all at sea level
  const int z = 12, x = 656, y = 1430, pad = 40, size = HABITAT_TILE + 2 * pad;
  const float meters = 26, seaLevel[4] = { 10, 10, 10, 10 };
  enum { SPECIES = 3, STRIDE = HABITAT_FEATURES + 1 };
  // One of the trees, one of the water, and one of trees 10 degrees warmer
  float weights[SPECIES * STRIDE] = { 0 }, shares[SPECIES];
  weights[0] = 1;
  weights[HABITAT_WATER] = -1;
  weights[STRIDE] = -1;
  weights[STRIDE + HABITAT_WATER] = 1;
  weights[2 * STRIDE] = 1;
  weights[2 * STRIDE + HABITAT_COVER_FEATURES + 1] = -1;
  weights[STRIDE - 1] = weights[2 * STRIDE - 1] = 10;
  weights[3 * STRIDE - 1] = 20;
  uint8_t *codes = malloc( (size_t)size * size );
  uint8_t *rgb = calloc( HABITAT_GROUND * HABITAT_GROUND, 3 );
  if ( !codes || !rgb ) abort( );
  // How far across the circle is, its radius, and how much of it is trees
  static const float places[5][3] = {
    { 0.5f, 1500, 0.5f }, { 0.9f, 1500, 1 }, { 0.1f, 1500, 0 }, { 0.75f, 1e6f, 0.5f }, { 1, 0, 1 },
  };
  for ( int i = 0; i < 5; i++ ) {
    for ( int j = 0; j < size * size; j++ ) codes[j] = j % size < size / 2 ? 80 : 10;
    int ok = habitatSuitedShares( weights, SPECIES, z, x, y, seaLevel, places[i][0], 0.5f,
                                  places[i][1], pad, meters, codes, rgb, shares );
    CHECK( ok, "no memory" );
    CHECK( fabsf( shares[0] - places[i][2] ) < 0.02f, "place %d trees %f", i, shares[0] );
    CHECK( fabsf( shares[0] + shares[1] - 1 ) < 1e-4f, "place %d water %f", i, shares[1] );
    CHECK( shares[2] == 0, "place %d too cold %f", i, shares[2] );
  }
  free( codes );
  free( rgb );
}

int main( void )
{
  testFeatures( 0 );
  testFeatures( 3 );
  testFeatures( 300 );
  testFeatures( 1000 );
  testPlan( );
  testGround( );
  testUnfilter( );
  testDraw( );
  testSuitedShares( );
  if ( failures == 0 ) printf( "HabitatTile: all passed\n" );
  return failures ? 1 : 0;
}
