// Tests HabitatTile.h: distances to the water's edge and shares of the
// surroundings against working them out pixel by pixel, where tiles get their
// land cover, and what ends up shaded. Plain C, so it also runs off a Mac:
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
      float f[HABITAT_FEATURES], sum = 0;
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

static void testDraw( void )
{
  // Water to the left of a north-south shore through the middle, trees to the right
  const int pad = 40, size = HABITAT_TILE + 2 * pad;
  const float meters = 26;
  float weights[HABITAT_FEATURES] = { 0 };
  // Suits within about 150 m of the water's edge, on either side
  static const float knots[HABITAT_KNOTS] = { -3, -3, 3, 3, -3, -3 };
  memcpy( weights + HABITAT_CLASSES, knots, sizeof( knots ) );
  uint8_t *codes = malloc( (size_t)size * size );
  uint8_t *alpha = malloc( HABITAT_TILE * HABITAT_TILE );
  if ( !codes || !alpha ) abort( );
  for ( int inRange = 1; inRange >= 0; inRange-- ) {
    uint8_t range[16];
    memset( range, inRange, 16 );
    for ( int i = 0; i < size * size; i++ ) codes[i] = i % size < size / 2 ? 80 : 10;
    int any = habitatDrawTile( pad, meters, codes, weights, range, 1, 1, 0.2f, alpha );
    CHECK( any == inRange, "any %d", any );
    const uint8_t *row = alpha + 100 * HABITAT_TILE;
    CHECK( row[128] == inRange * 255 && row[126] == inRange * 255, "shore %d", row[128] );
    CHECK( row[20] == 0 && row[236] == 0, "far from the shore %d %d", row[20], row[236] );
  }
  // Codes 0 (no data, at sea) count as water
  CHECK( habitatClass( 0 ) == HABITAT_WATER && habitatClass( 80 ) == HABITAT_WATER, "water" );
  CHECK( habitatClass( 95 ) == 9 && habitatClass( 100 ) == 10 && habitatClass( 90 ) == 8, "codes" );
  free( codes );
  free( alpha );
}

int main( void )
{
  testFeatures( 0 );
  testFeatures( 3 );
  testFeatures( 300 );
  testFeatures( 1000 );
  testPlan( );
  testDraw( );
  if ( failures == 0 ) printf( "HabitatTile: all passed\n" );
  return failures ? 1 : 0;
}
