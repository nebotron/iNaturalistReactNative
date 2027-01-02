#import <Accelerate/Accelerate.h>
#import <AVFoundation/AVFoundation.h>
#import <os/lock.h>
#import <os/proc.h>
#import <CoreImage/CoreImage.h>
#import <CoreLocation/CoreLocation.h>
#import <ImageIO/ImageIO.h>
#import <IOSurface/IOSurfaceRef.h>
#import <Metal/Metal.h>
#import <Photos/Photos.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTViewManager.h>
#import <UIKit/UIKit.h>
#include <dlfcn.h>
#include <mach/mach.h>
#include <sys/resource.h>
#include <malloc/malloc.h>
#include <stddef.h>
#include <unistd.h>
#include <stdlib.h>
#include "onnxruntime_c_api.h"
#import "ExposurePreview.h"
#import "GifClip.h"
#import "GifCrop.h"
#import "VideoAsset.h"
#import "CachedPhotoData.h"
#import "FileWriteStats.h"
#import "NetworkStats.h"
#import "AudioModelProviders.h"
#import "SubjectDetection.h"
#import "SubjectModelTrial.h"
#if __has_include( <InatLosslessJpeg/InatLosslessJpegCrop.h> )
#import <InatLosslessJpeg/InatLosslessJpegCrop.h>
#else
#import "InatLosslessJpegCrop.h"
#endif

@interface ImageCropper : NSObject <RCTBridgeModule>
@end

// Forward-declared so methods defined earlier in this file (updateAssetLocation)
// can call it; it is implemented further down.
@interface ImageCropper ()
- ( UIWindow * )inatKeyWindow;
@end

// A dismissal's completion block runs before UIKit has finished tearing the
// presentation down, and iOS won't present its Photos confirmation over a
// window it still considers busy — which leaves performChanges' completion
// handler hanging with no dialog on screen, the failure mode this whole file
// keeps chasing. Give the window a beat to settle before asking Photos for a
// transaction.
static const NSTimeInterval kInatDismissalSettleSeconds = 0.35;

static void inatAfterDismissalSettles( void ( ^work )( void ) )
{
  dispatch_after(
    dispatch_time( DISPATCH_TIME_NOW,
      ( int64_t )( kInatDismissalSettleSeconds * NSEC_PER_SEC ) ),
    dispatch_get_main_queue(),
    work );
}

@implementation ImageCropper

RCT_EXPORT_MODULE( );

// ─── YOLO / ONNX Runtime detection ──────────────────────────────────────────

// Where the detector looks, and how the boxes it finds are combined, is in
// SubjectDetection.h; this draws the photo and runs the model.

static OrtEnv     *s_ortEnv     = NULL;
static OrtSession *s_ortSession = NULL;
static BOOL        s_yoloFailed = NO;

// The detector on CoreML, for the canvas size of each of kSubjectViews (the
// windows' is one of them), used in place of the CPU's while s_useCoreML. Set by
// the detection queue, after the trial further down; the crop editor's prepares
// read them too. Once in use they're never released.
static OrtSession    *s_coreMLSessions[SUBJECT_FIXED_VIEWS];
static BOOL           s_useCoreML;
static int            s_coreMLFailures;  // in a row
static os_unfair_lock s_coreMLLock = OS_UNFAIR_LOCK_INIT;
// Failed runs in a row before the rest of this launch stays on the CPU
#define SUBJECT_COREML_MAX_FAILURES 3

// Opens the detector on the CPU for canvases of any size, or, given a coreMLCache
// (a directory for what CoreML makes of the model), for canvases of one size with
// CoreML running what it can of it (see AudioBirdId.m's openSession).
static OrtStatus *openDetector( int coreMLSide, NSString *coreMLCache, OrtSession **session )
{
  NSString          *path = [[NSBundle mainBundle] pathForResource:@"subject_detector" ofType:@"onnx"];
  const OrtApi      *ort  = OrtGetApiBase()->GetApi( ORT_API_VERSION );
  OrtSessionOptions *opts = NULL;
  if ( !path ) return ort->CreateStatus( ORT_NO_MODEL, "no subject_detector.onnx" );
  OrtStatus *status = ort->CreateSessionOptions( &opts );
  if ( status ) return status;
  ort->SetIntraOpNumThreads( opts, 2 );
  ort->SetInterOpNumThreads( opts, 1 );
  // ONNX Runtime 1.26's KleidiAI convolution (ArmKleidiAI::MlasConv, used
  // where the CPU has SME) held 1.15GB of working buffers at a 1.7GB memory
  // high water, all under this detector (native_heap_profile, Dec 2). MLAS's
  // own convolution runs the same model without them.
  status = ort->AddSessionConfigEntry( opts, "mlas.disable_kleidiai", "1" );
  if ( status ) ort->ReleaseStatus( status );
  // The arena keeps its peak working memory for good: about 65 MB in 5 of 8
  // native_heap_profile reports (Dec 27). Without it the same model gave
  // identical output about 1% slower in a server test.
  status = ort->DisableCpuMemArena( opts );
  if ( status ) ort->ReleaseStatus( status );
  status = NULL;
  if ( coreMLCache ) {
    // Fixed sizes, which the Neural Engine needs
    status = ort->AddFreeDimensionOverrideByName( opts, "batch", 1 );
    if ( !status ) status = ort->AddFreeDimensionOverrideByName( opts, "height", coreMLSide );
    if ( !status ) status = ort->AddFreeDimensionOverrideByName( opts, "width", coreMLSide );
    if ( !status ) status = ort->AddSessionConfigEntry( opts, AB_RECORD_PROVIDERS, "1" );
    if ( !status ) {
      const char *keys[]   = { "MLComputeUnits", "ModelFormat", "ModelCacheDirectory" };
      const char *values[] = { "CPUAndNeuralEngine", "NeuralNetwork",
                               coreMLCache.fileSystemRepresentation };
      status = ort->SessionOptionsAppendExecutionProvider( opts, "CoreML", keys, values, 3 );
    }
  }
  if ( !status ) status = ort->CreateSession( s_ortEnv, [path UTF8String], opts, session );
  ort->ReleaseSessionOptions( opts );
  return status;
}

static void initYOLOSession( void )
{
  static dispatch_once_t once;
  dispatch_once( &once, ^{
    const OrtApi *ort    = OrtGetApiBase()->GetApi( ORT_API_VERSION );
    OrtStatus    *status = ort->CreateEnv( ORT_LOGGING_LEVEL_WARNING, "iNat", &s_ortEnv );
    if ( !status ) status = openDetector( 0, nil, &s_ortSession );
    if ( status ) { ort->ReleaseStatus( status ); s_yoloFailed = YES; }
  } );
}

// Returns a [3 × side × side] float32 tensor (CHW, normalized 0-1) of the photo
// drawn on a grey canvas.
static float *preprocessForYOLO( UIImage *image, SubjectCanvas canvas )
{
  int W = canvas.side, H = canvas.side;
  UIGraphicsBeginImageContextWithOptions( CGSizeMake( W, H ), YES, 1.0 );
  CGContextRef gc = UIGraphicsGetCurrentContext();
  CGContextSetFillColorWithColor( gc, [UIColor colorWithWhite:127.0 / 255.0 alpha:1.0].CGColor );
  CGContextFillRect( gc, CGRectMake( 0, 0, W, H ) );
  if ( canvas.mirrored ) {
    CGContextTranslateCTM( gc, W, 0 );
    CGContextScaleCTM( gc, -1, 1 );
  }
  [image drawInRect:CGRectMake( canvas.left, canvas.top, canvas.width, canvas.height )];
  UIImage *lb = UIGraphicsGetImageFromCurrentImageContext();
  UIGraphicsEndImageContext();

  // Render into RGBA byte buffer
  CGColorSpaceRef cs  = CGColorSpaceCreateDeviceRGB();
  unsigned char  *raw = (unsigned char *)calloc( (size_t)W * H * 4, 1 );
  CGContextRef    bmp = CGBitmapContextCreate(
    raw, W, H, 8, (size_t)4 * W, cs,
    kCGBitmapByteOrder32Big | kCGImageAlphaNoneSkipLast );
  CGContextDrawImage( bmp, CGRectMake( 0, 0, W, H ), lb.CGImage );
  CGContextRelease( bmp );
  CGColorSpaceRelease( cs );

  // RGBA → normalized float32 CHW
  int     plane  = W * H;
  float  *tensor = (float *)malloc( (size_t)3 * plane * sizeof( float ) );
  for ( int i = 0; i < plane; i++ ) {
    tensor[0 * plane + i] = raw[i * 4 + 0] / 255.0f;
    tensor[1 * plane + i] = raw[i * 4 + 1] / 255.0f;
    tensor[2 * plane + i] = raw[i * 4 + 2] / 255.0f;
  }
  free( raw );
  return tensor;
}

// The model's output for a [3 × side × side] tensor, which this frees, or NULL.
// The caller releases it.
static OrtValue *detectorOutput( OrtSession *session, float *inputData, int side )
{
  const OrtApi *ort = OrtGetApiBase()->GetApi( ORT_API_VERSION );

  OrtMemoryInfo *memInfo;
  ort->CreateCpuMemoryInfo( OrtArenaAllocator, OrtMemTypeDefault, &memInfo );

  int64_t   inputShape[] = { 1, 3, side, side };
  OrtValue *inputTensor  = NULL;
  OrtStatus *status = ort->CreateTensorWithDataAsOrtValue(
    memInfo, inputData, (size_t)3 * side * side * sizeof( float ),
    inputShape, 4, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &inputTensor );
  ort->ReleaseMemoryInfo( memInfo );

  if ( status || !inputTensor ) {
    if ( status ) ort->ReleaseStatus( status );
    free( inputData );
    return NULL;
  }

  const char *inputNames[]  = { "images" };
  const char *outputNames[] = { "output0" };
  OrtValue   *outputs[1]    = { NULL };

  status = ort->Run( session, NULL,
                     inputNames,  (const OrtValue *const *)&inputTensor,  1,
                     outputNames, 1, outputs );
  ort->ReleaseValue( inputTensor );
  free( inputData );
  if ( status ) { ort->ReleaseStatus( status ); return NULL; }
  return outputs[0];
}

// Runs the model on one canvas: the photo's boxes, best first (subjectDecode),
// or -1 when it failed.
static int runYOLO( OrtSession *session, UIImage *image, SubjectCanvas canvas, SubjectBox *boxes )
{
  const OrtApi *ort    = OrtGetApiBase()->GetApi( ORT_API_VERSION );
  OrtValue     *output = detectorOutput( session, preprocessForYOLO( image, canvas ), canvas.side );
  if ( !output ) return -1;

  float     *out    = NULL;
  int        kept   = -1;
  OrtStatus *status = ort->GetTensorMutableData( output, (void **)&out );
  if ( status ) ort->ReleaseStatus( status );
  else          kept = subjectDecode( out, canvas, boxes );
  ort->ReleaseValue( output );
  return kept;
}

typedef struct {
  __unsafe_unretained UIImage                    *image;
  __unsafe_unretained NSMutableArray<NSNumber *> *viewMs;
  int coreMLRuns;
} YOLORunContext;

// The session for a canvas of this size while CoreML is in use, else NULL
static OrtSession *coreMLSessionInUse( int side )
{
  OrtSession *session = NULL;
  os_unfair_lock_lock( &s_coreMLLock );
  for ( int v = 0; s_useCoreML && v < SUBJECT_FIXED_VIEWS; v++ ) {
    if ( kSubjectViews[v].side == side ) session = s_coreMLSessions[v];
  }
  os_unfair_lock_unlock( &s_coreMLLock );
  return session;
}

static void noteCoreMLRun( BOOL worked )
{
  os_unfair_lock_lock( &s_coreMLLock );
  s_coreMLFailures = worked ? 0 : s_coreMLFailures + 1;
  if ( s_coreMLFailures >= SUBJECT_COREML_MAX_FAILURES ) s_useCoreML = NO;
  os_unfair_lock_unlock( &s_coreMLLock );
}

static int timedYOLORun( void *context, SubjectCanvas canvas, SubjectBox *boxes )
{
  YOLORunContext *run     = (YOLORunContext *)context;
  NSTimeInterval  started = [NSDate timeIntervalSinceReferenceDate];
  OrtSession     *coreML  = coreMLSessionInUse( canvas.side );
  int             kept    = -1;
  if ( coreML ) {
    kept = runYOLO( coreML, run->image, canvas, boxes );
    noteCoreMLRun( kept >= 0 );
    if ( kept >= 0 ) run->coreMLRuns++;
  }
  if ( kept < 0 ) kept = MAX( runYOLO( s_ortSession, run->image, canvas, boxes ), 0 );
  [run->viewMs addObject:@( (int)( ( [NSDate timeIntervalSinceReferenceDate] - started ) * 1000 ) )];
  return kept;
}

static double processCPUMs( void )
{
  return clock_gettime_nsec_np( CLOCK_PROCESS_CPUTIME_ID ) / 1e6;
}

// Returns {x,y,width,height} in top-left normalised coords, or nil if nothing
// detected. viewMs gets how long each run of the model took, drawing included;
// trialRun, if wanted, the answer and its cost for tryCoreML.
static NSDictionary *detectSubjectBoundsYOLO( UIImage *image, NSMutableArray<NSNumber *> *viewMs,
                                              SubjectTrialRun *trialRun )
{
  initYOLOSession();
  if ( s_yoloFailed || !s_ortSession ) return nil;

  YOLORunContext context = { image, viewMs, 0 };
  SubjectBox     subject;
  NSTimeInterval started = [NSDate timeIntervalSinceReferenceDate];
  double         usedMs  = processCPUMs( );
  bool found = subjectDetect( (float)image.size.width, (float)image.size.height,
                              timedYOLORun, &context, &subject );
  if ( trialRun ) {
    trialRun->ran    = true;
    trialRun->found  = found;
    if ( found ) trialRun->box = subject;
    trialRun->ms     = ( [NSDate timeIntervalSinceReferenceDate] - started ) * 1000;
    trialRun->usedMs = processCPUMs( ) - usedMs;
  }
  if ( !found ) return nil;

  // Scored by IoU against the crops people choose, even a weak detection beats
  // having none, so there is no confidence gate here.
  return @{ @"x": @( subject.x1 ), @"y": @( subject.y1 ),
            @"width": @( subject.x2 - subject.x1 ), @"height": @( subject.y2 - subject.y1 ),
            @"confidence": @( subject.conf ),
            @"onCoreML": @( context.coreMLRuns == (int)viewMs.count ) };
}

// ─── Exposure adjustment (GPU, shared by the saved file and the preview) ─────

// The brightness slider is an exposure control in stops: gain k = 2^stops. It
// is applied the way photo editors apply Exposure, not as a multiply on the
// encoded values clipped at 255 (which turned everything above 255/k white and
// shifted the hue of partly clipped colours):
//   1. sRGB-encoded values are decoded to linear light,
//   2. each pixel is multiplied by k,
//   3. a brightening gain rolls highlights off along a smooth shoulder above
//      kExposureKnee instead of clipping, so the source's white still lands on
//      white. The shoulder is driven by the pixel's brightest channel and all
//      three channels are scaled by the same factor, so hue and saturation
//      never shift,
//   4. the result is encoded back.
// It runs as a 3D colour lookup (CIColorCubeWithColorSpace) on the GPU through
// one Metal-backed Core Image context, and the crop writer and the live
// preview (ExposureImageView below) both draw through exposureFilteredImage,
// so what's saved is what the slider showed.
// The curve and the lookup cube are in ExposurePreview.h.

// The Metal-backed context every exposure render goes through. Intermediates
// aren't cached: each render is of a different gain.
static CIContext *exposureContext( void )
{
  static CIContext *context;
  static dispatch_once_t once;
  dispatch_once( &once, ^{
    id<MTLDevice> device = MTLCreateSystemDefaultDevice( );
    NSDictionary *options = @{ kCIContextCacheIntermediates: @NO };
    context = device
      ? [CIContext contextWithMTLDevice:device options:options]
      : [CIContext contextWithOptions:options];
  } );
  return context;
}

static NSData *exposureCubeData( float k )
{
  const int n = kExposureCubeSize;
  NSMutableData *data = [NSMutableData dataWithLength:sizeof( float ) * 4 * n * n * n];
  exposureFillCube( k, (float *)data.mutableBytes );
  return data;
}

// The cube for the last gain asked for, kept so a render per slider frame
// doesn't rebuild it when the gain hasn't moved.
static NSData *cachedExposureCubeData( float k )
{
  static NSData *cube;
  static float cubeGain = NAN;
  static os_unfair_lock lock = OS_UNFAIR_LOCK_INIT;
  os_unfair_lock_lock( &lock );
  if ( !cube || cubeGain != k ) {
    cube = exposureCubeData( k );
    cubeGain = k;
  }
  NSData *result = cube;
  os_unfair_lock_unlock( &lock );
  return result;
}

// image with gain k applied, drawn on the GPU into an 8-bit bitmap in colour
// space cs (the photo's own, so the cube's encoded values are the photo's
// encoded values and a wide-gamut photo keeps its gamut), or NULL. The caller
// releases it.
static CGImageRef exposureFilteredImage( CGImageRef image, float k, CGColorSpaceRef cs )
  CF_RETURNS_RETAINED;
static CGImageRef exposureFilteredImage( CGImageRef image, float k, CGColorSpaceRef cs )
{
  if ( !image || !cs ) return NULL;
  CIImage *input = [CIImage imageWithCGImage:image];
  CIFilter *cube = [CIFilter filterWithName:@"CIColorCubeWithColorSpace"];
  [cube setValue:input forKey:kCIInputImageKey];
  [cube setValue:@( kExposureCubeSize ) forKey:@"inputCubeDimension"];
  [cube setValue:cachedExposureCubeData( k ) forKey:@"inputCubeData"];
  [cube setValue:(__bridge id)cs forKey:@"inputColorSpace"];
  CIImage *output = cube.outputImage;
  if ( !output ) return NULL;
  return [exposureContext( ) createCGImage:output
                                  fromRect:input.extent
                                    format:kCIFormatRGBA8
                                colorSpace:cs];
}

// input with gain k applied, drawn on the GPU straight into surface, which a
// layer can show as its contents with no copy. The live preview draws a
// slider frame this way: through exposureFilteredImage every frame was read
// back into a full-size bitmap that Core Animation then copied again on the
// main thread, which also moves the slider's thumb, so the thumb stalled
// behind the photo. Synchronous: the surface is complete when this returns.
static BOOL exposureRenderToSurface( CIImage *input, float k, CGColorSpaceRef cs,
                                     IOSurfaceRef surface )
{
  if ( !input || !cs || !surface ) return NO;
  CIFilter *cube = [CIFilter filterWithName:@"CIColorCubeWithColorSpace"];
  [cube setValue:input forKey:kCIInputImageKey];
  [cube setValue:@( kExposureCubeSize ) forKey:@"inputCubeDimension"];
  [cube setValue:cachedExposureCubeData( k ) forKey:@"inputCubeData"];
  [cube setValue:(__bridge id)cs forKey:@"inputColorSpace"];
  CIImage *output = cube.outputImage;
  if ( !output ) return NO;
  [exposureContext( ) render:output toIOSurface:surface bounds:input.extent colorSpace:cs];
  return YES;
}

// A BGRA surface for an exposure preview frame, tagged with the colour space
// its values are encoded in so a wide-gamut photo is shown as one.
static IOSurfaceRef exposureCreateSurface( size_t width, size_t height, CGColorSpaceRef cs )
  CF_RETURNS_RETAINED;
static IOSurfaceRef exposureCreateSurface( size_t width, size_t height, CGColorSpaceRef cs )
{
  size_t bytesPerRow = IOSurfaceAlignProperty( kIOSurfaceBytesPerRow, width * 4 );
  NSDictionary *properties = @{
    (id)kIOSurfaceWidth: @( width ),
    (id)kIOSurfaceHeight: @( height ),
    (id)kIOSurfaceBytesPerElement: @4,
    (id)kIOSurfaceBytesPerRow: @( bytesPerRow ),
    (id)kIOSurfaceAllocSize: @( bytesPerRow * height ),
    (id)kIOSurfacePixelFormat: @( kCVPixelFormatType_32BGRA ),
  };
  IOSurfaceRef surface = IOSurfaceCreate( (__bridge CFDictionaryRef)properties );
  if ( surface && cs ) {
    CFPropertyListRef space = CGColorSpaceCopyPropertyList( cs );
    if ( space ) {
      IOSurfaceSetValue( surface, CFSTR( "IOSurfaceColorSpace" ), space );
      CFRelease( space );
    }
  }
  return surface;
}

// ─── Public detection entry point ────────────────────────────────────────────

// Longest side the detector reads: the size it was trained and scored on.
static const CGFloat kSubjectDetectionMaxPixel = 1024;

// The subject YOLO finds, or nil when it finds none (JS then shows the whole
// photo). The bounds carry how long detection took (detectMs, viewMs) for JS
// to log; nothing found means no timing. trialRun is as above.
static NSDictionary *detectSubjectBoundsForImage( UIImage *image, SubjectTrialRun *trialRun )
{
  if ( image.CGImage == NULL ) return nil;

  NSTimeInterval            started = [NSDate timeIntervalSinceReferenceDate];
  NSMutableArray<NSNumber *> *viewMs = [NSMutableArray array];
  NSDictionary *bounds = detectSubjectBoundsYOLO( image, viewMs, trialRun );
  if ( !bounds ) return nil;

  NSMutableDictionary *timed = [bounds mutableCopy];
  timed[@"detectMs"] = @( (int)( ( [NSDate timeIntervalSinceReferenceDate] - started ) * 1000 ) );
  timed[@"viewMs"]   = viewMs;
  return timed;
}

// ─── Image metadata helpers ──────────────────────────────────────────────────

static void updateMetadataForCrop( NSMutableDictionary *metadata, NSInteger width, NSInteger height )
{
  metadata[(NSString *)kCGImagePropertyPixelWidth]  = @( width );
  metadata[(NSString *)kCGImagePropertyPixelHeight] = @( height );
  metadata[(NSString *)kCGImagePropertyOrientation] = @( 1 );

  NSString            *exifKey = (__bridge NSString *)kCGImagePropertyExifDictionary;
  NSMutableDictionary *exif    = [[metadata[exifKey] mutableCopy] ?: @{} mutableCopy];
  exif[(NSString *)kCGImagePropertyExifPixelXDimension] = @( width );
  exif[(NSString *)kCGImagePropertyExifPixelYDimension] = @( height );
  metadata[exifKey] = exif;

  NSString            *tiffKey = (__bridge NSString *)kCGImagePropertyTIFFDictionary;
  NSMutableDictionary *tiff    = [[metadata[tiffKey] mutableCopy] ?: @{} mutableCopy];
  tiff[@"ImageWidth"]                                      = @( width );
  tiff[@"ImageLength"]                                     = @( height );
  tiff[(NSString *)kCGImagePropertyTIFFOrientation]        = @( 1 );
  metadata[tiffKey] = tiff;
}

// ─── Colour and resampling ───────────────────────────────────────────────────

// The colour space an 8-bit RGB bitmap of image should be drawn in: the
// image's own, so a Display P3 photo keeps the greens, reds and violets that
// sRGB can't hold (iNaturalist keeps the embedded profile, and browsers honour
// it), or Display P3 for a source an 8-bit SDR bitmap can't take as is -- an
// HDR (PQ/HLG) or extended-range space, grey, or no image at all. The caller
// releases it.
static CGColorSpaceRef drawingColorSpaceFor( CGImageRef image ) CF_RETURNS_RETAINED;
static CGColorSpaceRef drawingColorSpaceFor( CGImageRef image )
{
  CGColorSpaceRef space = image ? CGImageGetColorSpace( image ) : NULL;
  if ( space
    && CGColorSpaceGetModel( space ) == kCGColorSpaceModelRGB
    && !CGColorSpaceUsesITUR_2100TF( space )
    && !CGColorSpaceUsesExtendedRange( space ) ) {
    return CGColorSpaceRetain( space );
  }
  return CGColorSpaceCreateWithName( kCGColorSpaceDisplayP3 );
}

// image scaled so its longest side is at most maxPixel, by vImage's
// high-quality (Lanczos) resampling, in the colour space drawingColorSpaceFor
// picks. Drawing into a smaller bitmap instead resamples with a much shorter
// filter, which softens fine detail -- hairs, venation, scales -- and can alias
// it. Returns image itself, retained, when it already fits or maxPixel is 0;
// NULL on failure. The caller releases it.
static CGImageRef downscaledImage( CGImageRef image, CGFloat maxPixel ) CF_RETURNS_RETAINED;
static CGImageRef downscaledImage( CGImageRef image, CGFloat maxPixel )
{
  if ( !image ) return NULL;
  size_t  width   = CGImageGetWidth( image );
  size_t  height  = CGImageGetHeight( image );
  CGFloat longest = MAX( width, height );
  if ( maxPixel <= 0 || longest <= maxPixel ) return CGImageRetain( image );

  CGFloat scale        = maxPixel / longest;
  size_t  targetWidth  = MAX( (size_t)1, (size_t)llround( width * scale ) );
  size_t  targetHeight = MAX( (size_t)1, (size_t)llround( height * scale ) );

  CGColorSpaceRef       space  = drawingColorSpaceFor( image );
  vImage_CGImageFormat  format = {
    .bitsPerComponent = 8,
    .bitsPerPixel     = 32,
    .colorSpace       = space,
    .bitmapInfo       = (CGBitmapInfo)kCGImageAlphaNoneSkipLast | kCGBitmapByteOrderDefault,
    .version          = 0,
    .decode           = NULL,
    .renderingIntent  = kCGRenderingIntentDefault,
  };
  vImage_Buffer source      = { 0 };
  vImage_Buffer destination = { 0 };
  CGImageRef    scaled      = NULL;
  // vImage only for an image already in the space it is scaled in. An HDR
  // source goes through the draw below, which tone-maps it to SDR the way
  // every other 8-bit draw of it in this file does.
  CGColorSpaceRef own = CGImageGetColorSpace( image );
  BOOL sameSpace = own && CFEqual( own, space );
  if ( sameSpace
    && vImageBuffer_InitWithCGImage( &source, &format, NULL, image, kvImageNoFlags )
       == kvImageNoError ) {
    if ( vImageBuffer_Init( &destination, targetHeight, targetWidth, 32, kvImageNoFlags )
         == kvImageNoError ) {
      if ( vImageScale_ARGB8888( &source, &destination, NULL, kvImageHighQualityResampling )
           == kvImageNoError ) {
        scaled = vImageCreateCGImageFromBuffer(
          &destination, &format, NULL, NULL, kvImageNoFlags, NULL );
      }
      free( destination.data );
    }
    free( source.data );
  }
  // vImage works on a copy of the whole crop (128MB for a full-frame 32MP
  // raw); when that can't be had, or the source is HDR, a high-interpolation
  // draw needs only the output bitmap.
  if ( !scaled ) {
    CGContextRef ctx = CGBitmapContextCreate(
      NULL, targetWidth, targetHeight, 8, 0, space,
      (CGBitmapInfo)kCGImageAlphaNoneSkipLast | kCGBitmapByteOrderDefault );
    if ( ctx ) {
      CGContextSetInterpolationQuality( ctx, kCGInterpolationHigh );
      CGContextDrawImage( ctx, CGRectMake( 0, 0, targetWidth, targetHeight ), image );
      scaled = CGBitmapContextCreateImage( ctx );
      CGContextRelease( ctx );
    }
  }
  CGColorSpaceRelease( space );
  return scaled;
}

// Defined further down, with the thumbnail encode they were written for.
static BOOL     jpegDataIsDecodable( NSData *data );
static UIImage *rasterizedImage( UIImage *image );
static UIImage *drawnImage(
  UIImage *image, size_t width, size_t height, CGRect drawRect );

// ─── Raw decodes ──────────────────────────────────────────────────────────────

// The type ImageIO reads a file as, or nil when it can't open it.
static UTType *imageFileType( NSString *path )
{
  CGImageSourceRef src =
    CGImageSourceCreateWithURL( (__bridge CFURLRef)[NSURL fileURLWithPath:path], nil );
  if ( !src ) return nil;
  NSString *type = (__bridge NSString *)CGImageSourceGetType( src );
  UTType   *uti  = type ? [UTType typeWithIdentifier:type] : nil;
  CFRelease( src );
  return uti;
}

// Whether a file is a camera raw, by its contents rather than its name: a crop's
// preserved original is a CR3 written under a .jpg name.
static BOOL isCameraRawFile( NSString *path )
{
  return [imageFileType( path ) conformsToType:UTTypeRAWImage];
}

// A HEIC or HEIF (Canon's .HIF) photo. React Native's image loader decodes
// these through ImageIO like any JPEG, so the cropper draws the original file
// itself rather than a JPEG re-encode of it.
static BOOL isHeifFile( NSString *path )
{
  UTType *uti = imageFileType( path );
  return [uti.identifier isEqualToString:@"public.heif"]
    || [uti conformsToType:UTTypeHEIC] || [uti conformsToType:UTTypeHEIF];
}

// iOS's raw decoder fails intermittently, and the same file decodes fine
// moments later. The cropper, its preload and the Group Photos grid each decode
// on their own queue, so several 27MB CR3s were being decoded at once. Decode
// raws one at a time, and try one that gave no image again. A decode that gives
// an image without drawing anything into it isn't detected.
static const int        kRawDecodeAttempts     = 3;
static const useconds_t kRawDecodeRetryDelayUs = 300 * 1000;
// Anything else gets one more try.
static const int        kDecodeAttempts        = 2;

// Waiting for memory before each try didn't help: on Oct 22 a decode refused
// with 2.4GB free, while others succeeded with 600MB, and the wait added 3s to
// every raw decode, held under the lock below.
static uint64_t freeMB( void )
{
  return os_proc_available_memory( ) >> 20;
}

// What the app is charged for against its memory limit (what iOS kills it on),
// or -1 where task_info fails.
static long long footprintMB( void )
{
  task_vm_info_data_t    vm;
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  if ( task_info( mach_task_self( ), TASK_VM_INFO, (task_info_t)&vm, &count ) != KERN_SUCCESS ) {
    return -1;
  }
  return (long long)( vm.phys_footprint >> 20 );
}

// Free space on the volume the app writes to. When it runs out every write
// fails, and a bulk import of 50MB raws can take the last of it.
static uint64_t freeDiskMB( void )
{
  NSDictionary *attrs = [[NSFileManager defaultManager]
    attributesOfFileSystemForPath:NSHomeDirectory( ) error:nil];
  return [attrs[NSFileSystemFreeSize] unsignedLongLongValue] >> 20;
}

static NSLock *rawDecodeLock( void )
{
  static NSLock         *lock;
  static dispatch_once_t once;
  dispatch_once( &once, ^{ lock = [[NSLock alloc] init]; } );
  return lock;
}

// Runs attempt until it returns YES -- up to kDecodeAttempts tries for anything
// but a raw, which gets up to kRawDecodeAttempts, each holding the raw decode
// lock. Returns how many tries it took.
static int withRawDecodeRetries( NSString *path, BOOL ( ^attempt )( void ) )
{
  BOOL raw      = isCameraRawFile( path );
  int  attempts = 0;
  BOOL done     = NO;
  while ( !done && attempts < ( raw ? kRawDecodeAttempts : kDecodeAttempts ) ) {
    if ( attempts > 0 ) usleep( kRawDecodeRetryDelayUs );
    attempts += 1;
    if ( raw ) [rawDecodeLock( ) lock];
    @autoreleasepool {
      done = attempt( );
    }
    if ( raw ) [rawDecodeLock( ) unlock];
  }
  return attempts;
}

static NSData *encodedJpegWithMetadata( CGImageRef imageRef, NSDictionary *metadata )
{
  NSMutableData      *destinationData = [NSMutableData data];
  CGImageDestinationRef destination   = CGImageDestinationCreateWithData(
    (__bridge CFMutableDataRef)destinationData, CFSTR( "public.jpeg" ), 1, nil );
  if ( destination == NULL ) return nil;

  CGImageDestinationAddImage( destination, imageRef, (__bridge CFDictionaryRef)metadata );
  BOOL finalized = CGImageDestinationFinalize( destination );
  CFRelease( destination );
  return finalized ? destinationData : nil;
}

static NSData *jpegDataFromCroppedImage(
  CGImageRef       croppedRef,
  NSDictionary    *sourceMetadata,
  NSInteger        width,
  NSInteger        height
)
{
  NSMutableDictionary *metadata = sourceMetadata
    ? [sourceMetadata mutableCopy]
    : [NSMutableDictionary dictionary];
  updateMetadataForCrop( metadata, width, height );
  metadata[(NSString *)kCGImageDestinationLossyCompressionQuality] = @( 1.0 );

  NSData *data = encodedJpegWithMetadata( croppedRef, metadata );
  if ( jpegDataIsDecodable( data ) ) return data;

  // A CGImage whose pixels never materialized -- a lazy decode of the original
  // that turned into a no-op -- still encodes: ImageIO writes the container and
  // the metadata copied from the source and finalizes, so the result is a file
  // of a few kilobytes that no decoder can open. This data is written over the
  // photo it replaces, which made the upload resizer fail on it with "Error
  // decoding image data". Rasterizing forces the decode to happen now.
  UIImage *rasterized = rasterizedImage( [UIImage imageWithCGImage:croppedRef] );
  if ( !rasterized.CGImage ) return nil;
  // Rasterizing caps its longest side, so the dimensions can come back smaller
  // than the crop asked for; the metadata has to describe what was encoded.
  updateMetadataForCrop( metadata,
    (NSInteger)CGImageGetWidth( rasterized.CGImage ),
    (NSInteger)CGImageGetHeight( rasterized.CGImage ) );
  data = encodedJpegWithMetadata( rasterized.CGImage, metadata );
  return jpegDataIsDecodable( data ) ? data : nil;
}

// An 8-bit copy of image with exposure gain k applied (exposureFilteredImage),
// or NULL. The caller releases it.
static CGImageRef brightenedImage( CGImageRef image, float k )
{
  // In the image's own colour space: device RGB here clipped a wide-gamut
  // photo to sRGB whenever the brightness slider was touched.
  CGColorSpaceRef cs = drawingColorSpaceFor( image );
  CGImageRef adjusted = exposureFilteredImage( image, k, cs );
  CGColorSpaceRelease( cs );
  return adjusted;
}

// JPEG of cropRect (display coordinates) of image, scaled down to maxPixel on
// its longest side (0 keeps the crop's own size), with the source's metadata
// and brightness gain applied before the one encode, or nil if the decode put
// no pixels there. Scaling here, rather than leaving it to the upload resizer,
// is what makes a cropped photo's upload copy one JPEG encode instead of two.
static NSData *croppedJpegData( UIImage *image, CGRect cropRect, NSDictionary *srcMeta,
                                float brightness, CGFloat maxPixel )
{
  CGImageRef croppedRef = NULL;
  if ( image.imageOrientation == UIImageOrientationUp ) {
    // A sub-image of a CGImage that still only promises its pixels promises
    // them too: nothing here forces the decode, so a decode that turns into a
    // no-op is only discovered by the encoder below.
    croppedRef = CGImageCreateWithImageInRect( image.CGImage, cropRect );
  } else {
    // The crop rect is in the display (EXIF-oriented) coordinate space, but
    // image.CGImage is stored in the raw sensor orientation, so cropping it
    // directly would take the wrong region. Rather than redraw the entire
    // full-resolution image just to normalize orientation and then crop out a
    // small region — a large transient allocation on every image — draw only
    // the crop-sized region: drawInRect applies the orientation, and offsetting
    // the full image by -origin lands the wanted region in the small context.
    // Integer offsets at 1:1 scale, so the pixels match a full redraw + crop.
    UIImage *croppedImage = drawnImage(
      image,
      (size_t)cropRect.size.width,
      (size_t)cropRect.size.height,
      CGRectMake( -cropRect.origin.x, -cropRect.origin.y,
                  image.size.width, image.size.height ) );
    if ( croppedImage.CGImage ) croppedRef = CGImageRetain( croppedImage.CGImage );
  }
  if ( croppedRef ) {
    CGImageRef scaled = downscaledImage( croppedRef, maxPixel );
    CGImageRelease( croppedRef );
    croppedRef = scaled;
  }
  if ( croppedRef && brightness != 1.0f ) {
    CGImageRef adjusted = brightenedImage( croppedRef, brightness );
    CGImageRelease( croppedRef );
    croppedRef = adjusted;
  }

  NSData *data = croppedRef
    ? jpegDataFromCroppedImage( croppedRef,
                                srcMeta,
                                (NSInteger)CGImageGetWidth( croppedRef ),
                                (NSInteger)CGImageGetHeight( croppedRef ) )
    : nil;
  if ( croppedRef ) CGImageRelease( croppedRef );
  return data;
}

// ─── Queues for the heavy image methods ──────────────────────────────────

// A queue made with the default attributes doesn't drain an autorelease pool
// after each work item: what one autoreleases (full-resolution UIImages, their
// JPEG data, Vision's buffers) can live on until the worker thread drains,
// which a queue kept busy -- a bulk crop preloading 30 photos ahead -- may not
// do for many photos. On Nov 12 iOS killed the app for memory twice mid bulk
// crop at cropPreloadConcurrency 2; just before the second, a prepare started
// with 1.1GB free and no other prepare running, against 3.1GB at launch.
static dispatch_queue_attr_t drainEachWorkItem( dispatch_queue_attr_t attr )
{
  return dispatch_queue_attr_make_with_autorelease_frequency(
    attr, DISPATCH_AUTORELEASE_FREQUENCY_WORK_ITEM );
}

// This module has no methodQueue of its own, so React Native gives it one
// serial queue that every call to it shares. Three of its methods are heavy,
// and a bulk crop runs all three at once: the Group Photos grid behind the
// cropper generates a thumbnail per photo as it lands, the photo the user just
// confirmed is decoded and re-encoded at full resolution, and the next photo's
// subject is detected. On one shared queue the detection the cropper's spinner
// is actually waiting on sat behind seconds of work for photos that aren't on
// screen -- which is what the wait between photos was. Give each kind of work
// its own queue so they overlap. Each queue but prepare's stays serial, so this adds no
// concurrent full-resolution decodes: it only stops unrelated work from
// blocking the one the user is waiting for.
static dispatch_queue_t heavyImageQueue( const char *label )
{
  return dispatch_queue_create( label,
    dispatch_queue_attr_make_with_qos_class(
      drainEachWorkItem( DISPATCH_QUEUE_SERIAL ), QOS_CLASS_USER_INITIATED, 0 ) );
}

static dispatch_queue_t subjectDetectionQueue( void )
{
  static dispatch_queue_t queue;
  static dispatch_once_t  once;
  dispatch_once( &once, ^{
    queue = heavyImageQueue( "org.inaturalist.imagecropper.detect" );
  } );
  return queue;
}

// ---- The detector on CoreML ----
//
// A few dozen of the photos detected here are run on CoreML too, after the CPU's
// answer has gone out, and the app log gets how long each took and how far
// apart the boxes were. If they matched (SubjectModelTrial.h), CoreML does the
// detecting from then on; a run that fails there is done on the CPU instead.
// What CoreML made of the model (about 145 MB) is kept for the next launch. All of
// it runs on the detection queue, except opening CoreML, which takes seconds the
// first time and half of one after that, and waits for the first photo.

static NSString *const kSubjectTrialDefault = @"subjectCoreMLTrial";

typedef NS_ENUM( NSInteger, SubjectTrialState ) {
  SubjectTrialUnread,
  SubjectTrialClosed, SubjectTrialOpening, SubjectTrialOpen,  // the trial
  SubjectCoreMLClosed,                                        // passed in an earlier launch
  SubjectTrialOver,                                           // nothing left to do
};
static SubjectTrialState s_trialState = SubjectTrialUnread;
static SubjectModelTrial s_trial;
static int               s_trialStarts;
static NSString         *s_trialVersion;
static BOOL              s_trialPassed;
static NSDictionary     *s_trialOpened;  // how opening it went, for the report
static NSDictionary     *s_trialReport;  // until the log has it
static NSDictionary     *s_openReport;   // the same of opening it to use

static NSString *subjectCoreMLCache( void )
{
  return [NSSearchPathForDirectoriesInDomains( NSCachesDirectory, NSUserDomainMask, YES ).firstObject
    stringByAppendingPathComponent:@"subjectDetectorCoreML"];
}

static void deleteSubjectCoreMLCache( void )
{
  [[NSFileManager defaultManager] removeItemAtPath:subjectCoreMLCache( ) error:nil];
}

// Saves the finished trial's outcome, with how often CoreML has started opening
// since it last opened
static void saveSubjectOutcome( void )
{
  NSMutableDictionary *saved = [@{ @"version": s_trialVersion ?: @"", @"over": @YES,
                                   @"passed": @( s_trialPassed ), @"starts": @( s_trialStarts ) } mutableCopy];
  if ( s_trialReport ) saved[@"report"] = s_trialReport;
  [[NSUserDefaults standardUserDefaults] setObject:saved forKey:kSubjectTrialDefault];
}

// bounds, with the reports JS has still to log
static NSDictionary *withCoreMLReports( NSDictionary *bounds )
{
  if ( !bounds || ( !s_trialReport && !s_openReport ) ) return bounds;
  NSMutableDictionary *reporting = [bounds mutableCopy];
  if ( s_openReport ) reporting[@"coreMLOpened"] = s_openReport;
  s_openReport = nil;
  if ( s_trialReport ) {
    reporting[@"coreMLTrial"] = s_trialReport;
    s_trialReport = nil;
    saveSubjectOutcome( );
  }
  return reporting;
}

static void useSubjectCoreML( void )
{
  s_trialState = SubjectTrialOver;
  os_unfair_lock_lock( &s_coreMLLock );
  s_useCoreML = YES;
  os_unfair_lock_unlock( &s_coreMLLock );
}

// Only before they're in use
static void releaseSubjectCoreML( void )
{
  for ( int v = 0; v < SUBJECT_FIXED_VIEWS; v++ ) {
    if ( s_coreMLSessions[v] ) OrtGetApiBase()->GetApi( ORT_API_VERSION )->ReleaseSession( s_coreMLSessions[v] );
    s_coreMLSessions[v] = NULL;
  }
  deleteSubjectCoreMLCache( );
}

static void endSubjectTrial( NSString *error )
{
  s_trialPassed = !error && subjectTrialPassed( &s_trial );
  NSMutableDictionary *report = [subjectTrialReport( &s_trial ) mutableCopy];
  [report addEntriesFromDictionary:s_trialOpened ?: @{}];
  report[@"passed"] = @( s_trialPassed );
  if ( error ) report[@"error"] = error;
  s_trialReport = report;
  s_trialStarts = 0;
  saveSubjectOutcome( );
  if ( s_trialPassed ) {
    useSubjectCoreML( );
  } else {
    s_trialState = SubjectTrialOver;
    releaseSubjectCoreML( );
  }
}

static void saveSubjectTrial( void )
{
  [[NSUserDefaults standardUserDefaults] setObject:subjectTrialSaved( &s_trial, s_trialStarts, s_trialVersion )
                                            forKey:kSubjectTrialDefault];
}

// Opens one size and runs it once on an empty canvas, since the first run of a
// model on CoreML is slower. Returns what went wrong, or nil.
static NSString *openSubjectCoreMLSession( int side, NSString *cache, OrtSession **session,
                                           NSString **providers )
{
  const OrtApi *ort = OrtGetApiBase()->GetApi( ORT_API_VERSION );
  // ONNX Runtime doesn't check that what's there was made for this size
  cache = [cache stringByAppendingPathComponent:[@( side ) stringValue]];
  [[NSFileManager defaultManager] createDirectoryAtPath:cache withIntermediateDirectories:YES
                                             attributes:nil error:nil];
  OrtStatus *status = openDetector( side, cache, session );
  if ( status ) {
    NSString *message = @( ort->GetErrorMessage( status ) );
    ort->ReleaseStatus( status );
    return message;
  }
  *providers = ABModelProviders( ort, *session );
  float    *empty  = (float *)calloc( (size_t)3 * side * side, sizeof( float ) );
  OrtValue *output = empty ? detectorOutput( *session, empty, side ) : NULL;
  if ( !output ) return @"didn't run";
  ort->ReleaseValue( output );
  return nil;
}

// Detection queue, once opening to use it has ended
static void subjectCoreMLOpenedToUse( NSMutableDictionary *opened, NSString *error )
{
  s_openReport = opened;
  if ( !error ) {
    s_trialStarts = 0;
    useSubjectCoreML( );
  } else {
    // The CPU until the next launch, which tries again
    opened[@"error"] = error;
    s_trialState = SubjectTrialOver;
    releaseSubjectCoreML( );
  }
  saveSubjectOutcome( );
}

// Opens CoreML off the queue, for the trial or, once that has passed, to use
static void openSubjectCoreML( void )
{
  BOOL toUse = s_trialState == SubjectCoreMLClosed;
  if ( s_trialStarts >= SUBJECT_TRIAL_MAX_STARTS ) {
    endSubjectTrial( @"never finished opening" );
    return;
  }
  if ( os_proc_available_memory( ) < (size_t)SUBJECT_TRIAL_MIN_FREE_MB << 20 ) return;
  // Another model's or iOS version's, or what a start that was cut short left
  NSString *cache = [subjectCoreMLCache( ) stringByAppendingPathComponent:s_trialVersion];
  if ( s_trialStarts > 0 || ![[NSFileManager defaultManager] fileExistsAtPath:cache] ) deleteSubjectCoreMLCache( );
  s_trialStarts++;
  if ( toUse ) saveSubjectOutcome( );
  else saveSubjectTrial( );
  s_trialState = SubjectTrialOpening;
  dispatch_async( dispatch_get_global_queue( QOS_CLASS_UTILITY, 0 ), ^{
    NSTimeInterval       started = [NSDate timeIntervalSinceReferenceDate];
    NSMutableDictionary *opened  = [NSMutableDictionary dictionary];
    NSString            *error   = nil;
    OrtSession          *first = NULL, *second = NULL;
    NSString            *firstProviders = nil, *secondProviders = nil;
    // The whole app's, so other work meanwhile is in the difference too
    opened[@"beforeMB"] = @( footprintMB( ) );
    _Static_assert( SUBJECT_FIXED_VIEWS == 2, "opens a session for each view" );
    error = openSubjectCoreMLSession( kSubjectViews[0].side, cache, &first, &firstProviders );
    if ( !error ) error = openSubjectCoreMLSession( kSubjectViews[1].side, cache, &second, &secondProviders );
    opened[@"openMs"]  = @( round( ( [NSDate timeIntervalSinceReferenceDate] - started ) * 1000 ) );
    opened[@"afterMB"] = @( footprintMB( ) );
    if ( firstProviders ) opened[[NSString stringWithFormat:@"runs%d", kSubjectViews[0].side]] = firstProviders;
    if ( secondProviders ) opened[[NSString stringWithFormat:@"runs%d", kSubjectViews[1].side]] = secondProviders;
    dispatch_async( subjectDetectionQueue( ), ^{
      s_coreMLSessions[0] = first;
      s_coreMLSessions[1] = second;
      if ( toUse ) {
        subjectCoreMLOpenedToUse( opened, error );
        return;
      }
      s_trialOpened = opened;
      s_trialState  = SubjectTrialOpen;
      if ( error ) endSubjectTrial( error );
    } );
  } );
}

typedef struct {
  __unsafe_unretained UIImage *image;
  bool failed;
} SubjectTrialContext;

static int subjectTrialRunCanvas( void *context, SubjectCanvas canvas, SubjectBox *boxes )
{
  SubjectTrialContext *run  = (SubjectTrialContext *)context;
  int                  kept = -1;
  for ( int v = 0; v < SUBJECT_FIXED_VIEWS && !run->failed; v++ ) {
    if ( kSubjectViews[v].side != canvas.side ) continue;
    kept = runYOLO( s_coreMLSessions[v], run->image, canvas, boxes );
    break;
  }
  if ( kept < 0 ) run->failed = true;
  return MAX( kept, 0 );
}

static void readSubjectTrial( void )
{
  s_trialVersion = subjectTrialVersion(
    ABModelKey( [[NSBundle mainBundle] pathForResource:@"subject_detector" ofType:@"onnx"] ) );
  s_trialState = SubjectTrialOver;
  if ( !s_trialVersion ) return;
  NSDictionary *saved = [[NSUserDefaults standardUserDefaults] dictionaryForKey:kSubjectTrialDefault];
  if ( [saved[@"version"] isEqual:s_trialVersion] && [saved[@"over"] boolValue] ) {
    s_trialReport = saved[@"report"];
    s_trialStarts = [saved[@"starts"] intValue];
    s_trialPassed = [saved[@"passed"] boolValue];
    if ( s_trialPassed ) s_trialState = SubjectCoreMLClosed;
    return;
  }
  s_trialStarts = subjectTrialRestore( saved, s_trialVersion, &s_trial );
  s_trialState  = SubjectTrialClosed;
}

// Detection queue only, after the answer for this photo has gone out: opens
// CoreML if it's wanted, and compares it on this photo during the trial.
static void tryCoreML( UIImage *image, SubjectTrialRun cpu )
{
  static NSTimeInterval lastCompared;
  if ( s_trialState == SubjectTrialUnread ) readSubjectTrial( );
  if ( s_trialState == SubjectTrialOver || s_trialState == SubjectTrialOpening || !cpu.ran ) return;
  if ( s_trialState != SubjectTrialOpen ) {
    openSubjectCoreML( );
    return;
  }
  NSTimeInterval started = [NSDate timeIntervalSinceReferenceDate];
  if ( started - lastCompared < SUBJECT_TRIAL_SPACING_S ) return;

  SubjectTrialContext context = { image, false };
  SubjectTrialRun     coreML  = { 0 };
  double              usedMs  = processCPUMs( );
  coreML.found  = subjectDetect( (float)image.size.width, (float)image.size.height,
                                 subjectTrialRunCanvas, &context, &coreML.box );
  coreML.ran    = !context.failed;
  lastCompared  = [NSDate timeIntervalSinceReferenceDate];
  coreML.ms     = ( lastCompared - started ) * 1000;
  coreML.usedMs = processCPUMs( ) - usedMs;
  subjectTrialAdd( &s_trial, cpu, coreML );
  s_trialStarts = 0;
  if ( s_trial.photos >= SUBJECT_TRIAL_PHOTOS ) endSubjectTrial( nil );
  else saveSubjectTrial( );
}

// The crop editor's prepare gets a queue of its own rather than the detection
// one: the Group Photos grid detects subjects for a page of thumbnails at a
// time (20 at ~115ms), and the photo the user just opened waited 2-4s behind
// them. Concurrent: JS limits how many prepares run at once
// (cropPreloadConcurrency, 1 by default).
static dispatch_queue_t cropPrepareQueue( void )
{
  static dispatch_queue_t queue;
  static dispatch_once_t  once;
  dispatch_once( &once, ^{
    queue = dispatch_queue_create( "org.inaturalist.imagecropper.prepare",
      dispatch_queue_attr_make_with_qos_class(
        drainEachWorkItem( DISPATCH_QUEUE_CONCURRENT ), QOS_CLASS_USER_INITIATED, 0 ) );
  } );
  return queue;
}

static dispatch_queue_t cropWriteQueue( void )
{
  static dispatch_queue_t queue;
  static dispatch_once_t  once;
  dispatch_once( &once, ^{
    queue = heavyImageQueue( "org.inaturalist.imagecropper.crop" );
  } );
  return queue;
}

// Saving a faved USB photo to Photos: nobody is waiting on it, but it decodes
// the whole original (often a camera raw) to render the crop. At the crop
// queue's user-initiated priority that full-resolution decode ran alongside
// the Me grid the user had just faved from. Utility rather than background:
// it shares the raw decode lock with crops the user is waiting on.
static dispatch_queue_t photoSaveQueue( void )
{
  static dispatch_queue_t queue;
  static dispatch_once_t  once;
  dispatch_once( &once, ^{
    queue = dispatch_queue_create( "org.inaturalist.imagecropper.photosave",
      dispatch_queue_attr_make_with_qos_class(
        drainEachWorkItem( DISPATCH_QUEUE_SERIAL ), QOS_CLASS_UTILITY, 0 ) );
  } );
  return queue;
}

static dispatch_queue_t thumbnailQueue( void )
{
  static dispatch_queue_t queue;
  static dispatch_once_t  once;
  dispatch_once( &once, ^{
    queue = heavyImageQueue( "org.inaturalist.imagecropper.thumbnail" );
  } );
  return queue;
}

// ─── Exported React Native methods ───────────────────────────────────────────

RCT_EXPORT_METHOD( cropImage
                  : ( NSString * )inputPath originX
                  : ( nonnull NSNumber * )originX originY
                  : ( nonnull NSNumber * )originY width
                  : ( nonnull NSNumber * )width height
                  : ( nonnull NSNumber * )height outputPath
                  : ( NSString * )outputPath brightness
                  : ( nonnull NSNumber * )brightness maxPixel
                  : ( nonnull NSNumber * )maxPixel resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  // Off the shared method queue: a bulk crop writes this photo's crop
  // while the next photo's subject is being detected, and neither should
  // wait on the other. See heavyImageQueue above.
  dispatch_async( cropWriteQueue( ), ^{
    NSString *input  = [inputPath  stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    NSString *output = [outputPath stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    NSURL    *inputURL    = [NSURL fileURLWithPath:input];
    CGImageSourceRef src  = CGImageSourceCreateWithURL( (__bridge CFURLRef)inputURL, nil );
    // Asked for a GIF: every frame of the source is cropped, so it still plays
    if ( [output.pathExtension.lowercaseString isEqualToString:@"gif"] ) {
      CGFloat gifMaxPixel = [maxPixel doubleValue];
      float   gifGain     = [brightness floatValue];
      NSData *gif = InatCroppedGifData( src,
        CGRectMake( [originX integerValue], [originY integerValue],
                    [width integerValue],   [height integerValue] ),
        ^CGImageRef( CGImageRef frame ) {
          CGImageRef scaled = downscaledImage( frame, gifMaxPixel );
          if ( !scaled || gifGain == 1.0f ) return scaled;
          CGImageRef adjusted = brightenedImage( scaled, gifGain );
          CGImageRelease( scaled );
          return adjusted;
        } );
      if ( src ) CFRelease( src );
      if ( !gif ) { reject( @"CROP_FAILED", @"Could not crop GIF", nil ); return; }
      [[NSFileManager defaultManager]
        createDirectoryAtPath:[output stringByDeletingLastPathComponent]
        withIntermediateDirectories:YES attributes:nil error:nil];
      NSError *gifError = nil;
      if ( ![gif writeToFile:output options:NSDataWritingAtomic error:&gifError] ) {
        reject( @"CROP_FAILED", [NSString stringWithFormat:
          @"Could not write cropped GIF (freeDiskMB=%llu): %@", freeDiskMB( ),
          gifError.localizedDescription], nil );
        return;
      }
      INatNoteFileWrite( @"crop", gif.length );
      resolve( @{ @"path": output } );
      return;
    }
    NSDictionary *srcMeta = nil;
    if ( src ) {
      srcMeta = (__bridge_transfer NSDictionary *)CGImageSourceCopyPropertiesAtIndex( src, 0, nil );
      CFRelease( src );
    }

    CGRect cropRect = CGRectMake( [originX integerValue], [originY integerValue],
                                  [width integerValue],   [height integerValue] );
    __block UIImage  *image        = nil;
    __block NSData   *data         = nil;
    int attempts = withRawDecodeRetries( input, ^BOOL {
    image = [UIImage imageWithContentsOfFile:input];
    if ( !image ) return YES;
    data = croppedJpegData( image, cropRect, srcMeta, [brightness floatValue],
                            [maxPixel doubleValue] );
    return data != nil;
    } );
    if ( !image ) { reject( @"CROP_FAILED", @"Could not load image", nil ); return; }
    // Done with the decoded original (~130MB for a 32MP raw); free it before the
    // write rather than when this block ends, so the next raw decode has room.
    CGSize             decodedSize = CGSizeMake(
      image.size.width * image.scale, image.size.height * image.scale );
    UIImageOrientation orientation = image.imageOrientation;
    image = nil;

    if ( !data ) {
      CGImageSourceRef reread = CGImageSourceCreateWithURL( (__bridge CFURLRef)inputURL, nil );
      NSString *sourceType = reread
        ? [(__bridge NSString *)CGImageSourceGetType( reread ) copy]
        : nil;
      if ( reread ) CFRelease( reread );
      unsigned long long bytes = [[[NSFileManager defaultManager]
        attributesOfItemAtPath:input error:nil] fileSize];
      // "Could not encode cropped image" was the same sentence whether the file
      // was a raw this build can't demosaic, a copy that never finished, or a
      // crop rect that missed the image -- three different bugs, and eleven
      // lines of the Sep 18-19 app log that could not say which.
      reject( @"CROP_FAILED", [NSString stringWithFormat:
        @"Could not encode cropped image (type=%@, %llu bytes, decoded=%.0fx%.0f, "
         "orientation=%ld, crop=%.0f,%.0f %.0fx%.0f, attempts=%d, freeMB=%zu)",
        sourceType ?: @"unknown", bytes,
        decodedSize.width, decodedSize.height,
        ( long )orientation,
        cropRect.origin.x, cropRect.origin.y,
        cropRect.size.width, cropRect.size.height, attempts,
        os_proc_available_memory( ) >> 20], nil );
      return;
    }

    [[NSFileManager defaultManager]
      createDirectoryAtPath:[output stringByDeletingLastPathComponent]
      withIntermediateDirectories:YES attributes:nil error:nil];
    NSError *writeError = nil;
    if ( ![data writeToFile:output options:NSDataWritingAtomic error:&writeError] ) {
      reject( @"CROP_FAILED", [NSString stringWithFormat:
        @"Could not write cropped image (freeDiskMB=%llu): %@", freeDiskMB( ),
        writeError.localizedDescription], nil );
      return;
    }
    INatNoteFileWrite( @"crop", data.length );
    resolve( @{
      @"path": output,
    } );
  } );
}

// Exports a PHAsset to a local file using PHAssetResourceManager, which writes
// the original file bytes verbatim — preserving all EXIF metadata (GPS,
// timestamp, camera make/model, etc.) without re-encoding.
RCT_EXPORT_METHOD( exportPHAsset
                  : ( NSString * )phUri destPath
                  : ( NSString * )destPath resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  [self exportAsset:phUri destPath:destPath currentVersion:NO resolver:resolve rejecter:reject];
}

// Like exportPHAsset, but the asset as Photos currently shows it: the edited
// rendition when the user edited the photo, else the original. Both are the
// file's own bytes, with no decode or re-encode -- this replaces
// copyAssetsFileIOS for crop sources, which decoded the photo and re-encoded
// it as a maximum-quality JPEG several times the original's size, a full
// decode, encode and write per photo before the cropper had even started.
// Resolves with the resource's type identifier too, since it may be HEIC.
RCT_EXPORT_METHOD( exportPHAssetCurrentVersion
                  : ( NSString * )phUri destPath
                  : ( NSString * )destPath resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  [self exportAsset:phUri destPath:destPath currentVersion:YES resolver:resolve rejecter:reject];
}

- (void)exportAsset:(NSString *)phUri
           destPath:(NSString *)destPath
     currentVersion:(BOOL)currentVersion
           resolver:(RCTPromiseResolveBlock)resolve
           rejecter:(RCTPromiseRejectBlock)reject
{
  // This module has no methodQueue of its own, so React Native gives it one
  // serial queue that every call to it shares. Everything below up to
  // writeDataForAssetResource is a synchronous trip through the Photos
  // database, and an import runs one of these per photo: on that shared serial
  // queue the lookups could not overlap, so the setup cost of a 200-photo
  // import added up end to end before counting a single byte copied — and any
  // other ImageCropper call (a crop, a thumbnail) queued behind all of it.
  // Hop to a concurrent queue so the lookups run alongside each other. The
  // work that follows is unchanged: writeDataForAssetResource is asynchronous
  // and its handlers already hop to the main queue, which is what serializes
  // the state they share.
  dispatch_async( dispatch_get_global_queue( QOS_CLASS_USER_INITIATED, 0 ), ^{
    NSString *localIdentifier = [phUri hasPrefix:@"ph://"]
      ? [phUri substringFromIndex:5]
      : phUri;

    PHFetchResult<PHAsset *> *result =
      [PHAsset fetchAssetsWithLocalIdentifiers:@[localIdentifier] options:nil];
    PHAsset *asset = result.firstObject;
    if ( !asset ) {
      reject( @"EXPORT_FAILED", @"PHAsset not found", nil );
      return;
    }

    PHAssetResource *photoResource = nil;
    for ( PHAssetResource *r in [PHAssetResource assetResourcesForAsset:asset] ) {
      if ( currentVersion && r.type == PHAssetResourceTypeFullSizePhoto ) {
        photoResource = r;
        break;
      }
      if ( r.type == PHAssetResourceTypePhoto && !photoResource ) {
        photoResource = r;
        if ( !currentVersion ) break;
      }
    }
    if ( !photoResource ) {
      reject( @"EXPORT_FAILED", @"No photo resource found for asset", nil );
      return;
    }

    NSString *dest = [destPath stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    [[NSFileManager defaultManager]
      createDirectoryAtPath:[dest stringByDeletingLastPathComponent]
      withIntermediateDirectories:YES attributes:nil error:nil];

    PHAssetResourceRequestOptions *options = [[PHAssetResourceRequestOptions alloc] init];
    options.networkAccessAllowed = YES;

    // An offloaded (iCloud-optimized) asset over a weak connection can fail the
    // iCloud fetch rather than just being slow, surfacing as the opaque
    // "PHPhotosErrorDomain error -1" — retry with backoff instead of failing
    // the import on the first hiccup, giving the download time to complete.
    static const NSInteger maxAttempts = 5;
    NSArray<NSNumber *> *retryDelaySeconds = @[@2, @4, @8, @16];

    // writeDataForAssetResource can also simply never call back: the app log
    // shows imports that logged "Done tapped" and no "settled" line at all, then
    // a relaunch — one wedged asset leaves Promise.all pending forever, so the
    // whole import hangs with a frozen progress bar until the user kills the app.
    // There is no way to cancel the request, so stop waiting on it instead:
    // networkAccessAllowed downloads report progress, and an export that has made
    // none for this long is wedged rather than slow. A download that is merely
    // slow keeps ticking and is left alone however long it takes.
    static const NSTimeInterval stallTimeoutSeconds = 60;
    static const NSTimeInterval stallCheckSeconds = 5;
    __block BOOL settled = NO;
    __block double lastProgress = 0;
    __block NSTimeInterval lastProgressAt = [NSDate timeIntervalSinceReferenceDate];
    // Progress is only reported for a file Photos has to fetch from iCloud
    __block BOOL downloaded = NO;
    options.progressHandler = ^( double progress ) {
      downloaded = YES;
      lastProgress = progress;
      lastProgressAt = [NSDate timeIntervalSinceReferenceDate];
    };

    __block void ( ^attemptExport )( NSInteger );
    attemptExport = ^( NSInteger attemptNumber ) {
      lastProgressAt = [NSDate timeIntervalSinceReferenceDate];
      // writeDataForAssetResource refuses to write to a path that already
      // exists, and reports that refusal as the same opaque "PHPhotosErrorDomain
      // error -1" a failed iCloud fetch gives. A first attempt that fails partway
      // leaves its partial file behind, so every retry after it was failing on
      // the leftover rather than retrying the download — which is why the app log
      // held 158 export failures and not one "Exported after N attempt(s)".
      [[NSFileManager defaultManager] removeItemAtPath:dest error:nil];
      [[PHAssetResourceManager defaultManager]
        writeDataForAssetResource:photoResource
        toFile:[NSURL fileURLWithPath:dest]
        options:options
        completionHandler:^( NSError *error ) {
          dispatch_async( dispatch_get_main_queue(), ^{
            // A write we already gave up on can still call back later; it must
            // not resolve a promise that was rejected, nor start a retry that
            // would race a live write over the same destination path.
            if ( settled ) { return; }
            if ( !error ) {
              settled = YES;
              resolve( @{
                @"uri": [NSString stringWithFormat:@"file://%@", dest],
                @"attempts": @( attemptNumber + 1 ),
                @"downloaded": @( downloaded ),
                @"uti": photoResource.uniformTypeIdentifier ?: @"",
              } );
              attemptExport = nil;
              return;
            }
            if ( attemptNumber + 1 >= maxAttempts ) {
              // localizedDescription for these is always the same opaque sentence,
              // so carry the domain and code that identify which failure it was.
              NSString *message = [NSString stringWithFormat:@"%@ [%@ %ld] (after %ld attempt(s))",
                error.localizedDescription, error.domain, ( long )error.code,
                ( long )( attemptNumber + 1 )];
              settled = YES;
              reject( @"EXPORT_FAILED", message, error );
              attemptExport = nil;
              return;
            }
            NSTimeInterval delay = retryDelaySeconds[attemptNumber].doubleValue;
            dispatch_after(
              dispatch_time( DISPATCH_TIME_NOW, ( int64_t )( delay * NSEC_PER_SEC ) ),
              dispatch_get_main_queue(),
              ^{ if ( !settled ) { attemptExport( attemptNumber + 1 ); } }
            );
          } );
        }];
    };

    __block void ( ^watchForStall )( void );
    // watchForStall and the __block slot holding it retain each other, so the
    // slot has to be cleared to break the cycle — but never from inside the block
    // itself, which would free the running block (and the reject block it
    // captures) mid-call. Hop to the next main-queue turn instead.
    void ( ^releaseWatch )( void ) = ^{
      dispatch_async( dispatch_get_main_queue(), ^{ watchForStall = nil; } );
    };
    watchForStall = ^{
      if ( settled ) { releaseWatch( ); return; }
      NSTimeInterval idleFor = [NSDate timeIntervalSinceReferenceDate] - lastProgressAt;
      if ( idleFor >= stallTimeoutSeconds ) {
        settled = YES;
        attemptExport = nil;
        // A stable marker so the app log can count these separately from the
        // iCloud fetch failures that do come back with an error.
        reject( @"EXPORT_STALLED",
          [NSString stringWithFormat:@"export_stalled: no progress for %.0fs (progress=%.2f)",
            idleFor, lastProgress],
          nil );
        releaseWatch( );
        return;
      }
      dispatch_after(
        dispatch_time( DISPATCH_TIME_NOW, ( int64_t )( stallCheckSeconds * NSEC_PER_SEC ) ),
        dispatch_get_main_queue(),
        ^{ if ( watchForStall ) { watchForStall( ); } }
      );
    };

    attemptExport( 0 );
    dispatch_after(
      dispatch_time( DISPATCH_TIME_NOW, ( int64_t )( stallCheckSeconds * NSEC_PER_SEC ) ),
      dispatch_get_main_queue(),
      ^{ watchForStall( ); }
    );
  } );
}

// Updates the location metadata of an existing Photos-library asset. Unlike
// exportPHAsset, this mutates the user's actual Photos library (not just an
// app-local copy), so tracked-location corrections show up in the Photos app.
// Only fills in location for assets that are missing it: if the asset already
// carries a location we leave it untouched (resolving @NO) rather than
// overwriting the photo's own GPS metadata.
//
// Like a deletion, this can trigger a system confirmation the first
// time an app modifies an asset it doesn't own - and iOS silently refuses to
// present that confirmation over an already-presented modal, leaving
// performChanges' completion handler (and this promise) hanging forever. So
// dismiss any presented modal first so the confirmation has somewhere to go.
RCT_EXPORT_METHOD( updateAssetLocation
                  : ( NSString * )phUri latitude
                  : ( nonnull NSNumber * )latitude longitude
                  : ( nonnull NSNumber * )longitude resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( dispatch_get_main_queue(), ^{
    NSString *localIdentifier = [phUri hasPrefix:@"ph://"]
      ? [phUri substringFromIndex:5]
      : phUri;

    PHFetchResult<PHAsset *> *result =
      [PHAsset fetchAssetsWithLocalIdentifiers:@[localIdentifier] options:nil];
    PHAsset *asset = result.firstObject;
    if ( !asset ) {
      reject( @"UPDATE_LOCATION_FAILED", @"PHAsset not found", nil );
      return;
    }

    if ( asset.location != nil ) {
      resolve( @NO );
      return;
    }

    CLLocation *location = [[CLLocation alloc] initWithLatitude:[latitude doubleValue]
                                                       longitude:[longitude doubleValue]];

    void ( ^doUpdate )( void ) = ^{
      [[PHPhotoLibrary sharedPhotoLibrary] performChanges:^{
        PHAssetChangeRequest *changeRequest = [PHAssetChangeRequest changeRequestForAsset:asset];
        changeRequest.location = location;
      } completionHandler:^( BOOL success, NSError *error ) {
        if ( success ) {
          resolve( @YES );
        } else {
          reject( @"UPDATE_LOCATION_FAILED", error.localizedDescription, error );
        }
      }];
    };

    UIWindow *keyWindow = [self inatKeyWindow];
    UIViewController *root = keyWindow.rootViewController;
    if ( root.presentedViewController ) {
      [root dismissViewControllerAnimated:NO completion:^{
        inatAfterDismissalSettles( doUpdate );
      }];
    } else {
      doUpdate();
    }
  } );
}

// Applies location to many assets in a single PHPhotoLibrary transaction.
// One performChanges means one system confirmation instead of one per photo:
// a group-photo import fired a separate transaction for every photo missing
// GPS, back to back, in the seconds before the deletion that then hung. See
// the batching note in applyTrackedLocationToPhotos.ts.
RCT_EXPORT_METHOD( updateAssetLocations
                  : ( NSArray<NSDictionary *> * )updates resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( dispatch_get_main_queue(), ^{
    NSMutableArray<NSString *> *ids = [NSMutableArray array];
    for ( NSDictionary *update in updates ) {
      NSString *phUri = update[@"phUri"];
      if ( ![phUri isKindOfClass:[NSString class]] ) { continue; }
      [ids addObject:( [phUri hasPrefix:@"ph://"] ? [phUri substringFromIndex:5] : phUri )];
    }

    PHFetchResult<PHAsset *> *fetched =
      [PHAsset fetchAssetsWithLocalIdentifiers:ids options:nil];
    NSMutableDictionary<NSString *, PHAsset *> *assetsById = [NSMutableDictionary dictionary];
    for ( PHAsset *asset in fetched ) {
      NSString *identifier = asset.localIdentifier;
      NSRange slash = [identifier rangeOfString:@"/"];
      if ( slash.location != NSNotFound ) {
        identifier = [identifier substringToIndex:slash.location];
      }
      assetsById[identifier] = asset;
    }

    // Collect the assets that actually need a write. As in updateAssetLocation,
    // an asset that already carries its own GPS is left alone. An empty change
    // block can make performChanges never call its completion handler, so
    // resolve without opening a transaction at all.
    NSMutableArray<PHAsset *> *targets = [NSMutableArray array];
    NSMutableArray<CLLocation *> *locations = [NSMutableArray array];
    for ( NSDictionary *update in updates ) {
      NSString *phUri = update[@"phUri"];
      if ( ![phUri isKindOfClass:[NSString class]] ) { continue; }
      NSString *identifier = [phUri hasPrefix:@"ph://"] ? [phUri substringFromIndex:5] : phUri;
      NSRange slash = [identifier rangeOfString:@"/"];
      if ( slash.location != NSNotFound ) {
        identifier = [identifier substringToIndex:slash.location];
      }
      PHAsset *asset = assetsById[identifier];
      if ( !asset || asset.location != nil ) { continue; }
      [targets addObject:asset];
      [locations addObject:[[CLLocation alloc]
        initWithLatitude:[update[@"latitude"] doubleValue]
        longitude:[update[@"longitude"] doubleValue]]];
    }

    if ( targets.count == 0 ) {
      resolve( @{ @"updated": @0, @"requested": @( updates.count ) } );
      return;
    }

    void ( ^doUpdate )( void ) = ^{
      [[PHPhotoLibrary sharedPhotoLibrary] performChanges:^{
        [targets enumerateObjectsUsingBlock:^( PHAsset *asset, NSUInteger idx, BOOL *stop ) {
          PHAssetChangeRequest *changeRequest =
            [PHAssetChangeRequest changeRequestForAsset:asset];
          changeRequest.location = locations[idx];
        }];
      } completionHandler:^( BOOL success, NSError *error ) {
        if ( success ) {
          resolve( @{ @"updated": @( targets.count ), @"requested": @( updates.count ) } );
        } else {
          reject( @"UPDATE_LOCATION_FAILED", error.localizedDescription, error );
        }
      }];
    };

    UIWindow *keyWindow = [self inatKeyWindow];
    UIViewController *root = keyWindow.rootViewController;
    if ( root.presentedViewController ) {
      [root dismissViewControllerAnimated:NO completion:^{
        inatAfterDismissalSettles( doUpdate );
      }];
    } else {
      doUpdate();
    }
  } );
}

// Files assets into an album this app owns, creating it the first time.
//
// This is the one Photos-library write that still works on a device where
// deleteAssets has stopped answering, and it is why it exists: adding to an
// album the app created asks the user for nothing, so PhotoKit takes it and
// answers it in milliseconds, exactly as the no-op modify probe does. Deleting
// these photos in the Photos app works fine, so gathering them where the user
// can select them all at once is worth having whether or not the app's own
// deletion ever comes back.
//
// Assets already in the album are left out: addAssets happily adds a second
// copy of the same asset, and a cleanup run every day would otherwise fill the
// album with duplicates.
RCT_EXPORT_METHOD( addAssetsToAlbum
                  : ( NSArray<NSString *> * )phUris album
                  : ( NSString * )title resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( dispatch_get_main_queue(), ^{
    NSMutableArray<NSString *> *ids = [NSMutableArray array];
    for ( NSString *u in ( phUris ?: @[] ) ) {
      [ids addObject:( [u hasPrefix:@"ph://"] ? [u substringFromIndex:5] : u )];
    }
    PHFetchResult<PHAsset *> *fetched = ids.count > 0
      ? [PHAsset fetchAssetsWithLocalIdentifiers:ids options:nil]
      : nil;
    if ( fetched.count == 0 ) {
      resolve( @{ @"added": @0, @"requested": @( ids.count ), @"alreadyIn": @0 } );
      return;
    }

    PHFetchOptions *byTitle = [[PHFetchOptions alloc] init];
    byTitle.predicate = [NSPredicate predicateWithFormat:@"localizedTitle = %@", title];
    // Every album with this title, not just the first: iCloud can leave two
    // behind (one per device that created it), and filing into whichever the
    // fetch happens to return first left the one the user opened holding a
    // single photo after 293 had been "added".
    PHFetchResult<PHAssetCollection *> *albums =
      [PHAssetCollection fetchAssetCollectionsWithType:PHAssetCollectionTypeAlbum
                                               subtype:PHAssetCollectionSubtypeAlbumRegular
                                               options:byTitle];

    // Per album, what it lacks, so the same photo isn't filed twice.
    NSMutableArray<PHAssetCollection *> *targets = [NSMutableArray array];
    NSMutableArray<NSArray<PHAsset *> *> *missing = [NSMutableArray array];
    NSUInteger toAddCount = 0;
    for ( PHAssetCollection *album in albums ) {
      NSMutableSet<NSString *> *present = [NSMutableSet set];
      for ( PHAsset *asset in [PHAsset fetchAssetsInAssetCollection:album options:nil] ) {
        [present addObject:asset.localIdentifier];
      }
      NSMutableArray<PHAsset *> *lacking = [NSMutableArray array];
      for ( PHAsset *asset in fetched ) {
        if ( ![present containsObject:asset.localIdentifier] ) { [lacking addObject:asset]; }
      }
      if ( lacking.count == 0 ) { continue; }
      [targets addObject:album];
      [missing addObject:lacking];
      toAddCount = MAX( toAddCount, lacking.count );
    }
    NSUInteger alreadyIn = fetched.count - toAddCount;
    if ( albums.count > 0 && targets.count == 0 ) {
      resolve( @{
        @"added": @0,
        @"requested": @( ids.count ),
        @"alreadyIn": @( alreadyIn ),
        @"albums": @( albums.count ),
      } );
      return;
    }
    if ( albums.count == 0 ) { toAddCount = fetched.count; alreadyIn = 0; }

    NSDate *startedAt = [NSDate date];
    [[PHPhotoLibrary sharedPhotoLibrary] performChanges:^{
      if ( albums.count == 0 ) {
        [[PHAssetCollectionChangeRequest creationRequestForAssetCollectionWithTitle:title]
          addAssets:fetched];
        return;
      }
      [targets enumerateObjectsUsingBlock:^( PHAssetCollection *album, NSUInteger idx, BOOL *stop ) {
        [[PHAssetCollectionChangeRequest changeRequestForAssetCollection:album]
          addAssets:missing[idx]];
      }];
    } completionHandler:^( BOOL success, NSError *error ) {
      NSInteger ms = ( NSInteger )( [[NSDate date] timeIntervalSinceDate:startedAt] * 1000 );
      if ( success ) {
        // Read back, rather than report what was asked for: success has been
        // logged for photos the user then couldn't find in the album.
        NSMutableArray<NSString *> *fetchedIds = [NSMutableArray array];
        for ( PHAsset *asset in fetched ) { [fetchedIds addObject:asset.localIdentifier]; }
        PHFetchOptions *only = [[PHFetchOptions alloc] init];
        only.predicate = [NSPredicate predicateWithFormat:@"localIdentifier IN %@", fetchedIds];
        NSUInteger inAlbum = NSUIntegerMax;
        for ( PHAssetCollection *album in [PHAssetCollection
          fetchAssetCollectionsWithType:PHAssetCollectionTypeAlbum
                                subtype:PHAssetCollectionSubtypeAlbumRegular
                                options:byTitle] ) {
          inAlbum = MIN( inAlbum,
            ( NSUInteger )[PHAsset fetchAssetsInAssetCollection:album options:only].count );
        }
        resolve( @{
          @"added": @( toAddCount ),
          @"requested": @( ids.count ),
          @"alreadyIn": @( alreadyIn ),
          @"createdAlbum": @( albums.count == 0 ),
          @"albums": @( MAX( albums.count, ( NSUInteger )1 ) ),
          @"inAlbum": @( inAlbum == NSUIntegerMax ? 0 : inAlbum ),
          @"ms": @( ms ),
        } );
      } else {
        reject( @"ALBUM_ADD_FAILED",
          [NSString stringWithFormat:@"adding %lu asset(s) to \"%@\" failed after %ldms: %@",
            ( unsigned long )toAddCount, title, ( long )ms,
            error.localizedDescription ?: @"unknown"],
          error );
      }
    }];
  } );
}

// Takes photos back out of every album with this title, e.g. once the
// observation they're on is faved. Asks for nothing, like addAssetsToAlbum,
// and skips the write entirely when none of them are in it.
RCT_EXPORT_METHOD( removeAssetsFromAlbum
                  : ( NSArray<NSString *> * )phUris album
                  : ( NSString * )title resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( dispatch_get_main_queue(), ^{
    NSMutableSet<NSString *> *ids = [NSMutableSet set];
    for ( NSString *u in ( phUris ?: @[] ) ) {
      [ids addObject:( [u hasPrefix:@"ph://"] ? [u substringFromIndex:5] : u )];
    }
    PHFetchOptions *byTitle = [[PHFetchOptions alloc] init];
    byTitle.predicate = [NSPredicate predicateWithFormat:@"localizedTitle = %@", title];
    PHFetchResult<PHAssetCollection *> *albums = ids.count > 0
      ? [PHAssetCollection fetchAssetCollectionsWithType:PHAssetCollectionTypeAlbum
                                                 subtype:PHAssetCollectionSubtypeAlbumRegular
                                                 options:byTitle]
      : nil;

    NSMutableArray<PHAssetCollection *> *targets = [NSMutableArray array];
    NSMutableArray<NSArray<PHAsset *> *> *present = [NSMutableArray array];
    NSUInteger removeCount = 0;
    for ( PHAssetCollection *album in albums ) {
      NSMutableArray<PHAsset *> *inAlbum = [NSMutableArray array];
      for ( PHAsset *asset in [PHAsset fetchAssetsInAssetCollection:album options:nil] ) {
        if ( [ids containsObject:asset.localIdentifier] ) { [inAlbum addObject:asset]; }
      }
      if ( inAlbum.count == 0 ) { continue; }
      [targets addObject:album];
      [present addObject:inAlbum];
      removeCount = MAX( removeCount, inAlbum.count );
    }
    if ( targets.count == 0 ) {
      resolve( @{ @"removed": @0, @"requested": @( ids.count ) } );
      return;
    }

    [[PHPhotoLibrary sharedPhotoLibrary] performChanges:^{
      [targets enumerateObjectsUsingBlock:^( PHAssetCollection *album, NSUInteger idx, BOOL *stop ) {
        [[PHAssetCollectionChangeRequest changeRequestForAssetCollection:album]
          removeAssets:present[idx]];
      }];
    } completionHandler:^( BOOL success, NSError *error ) {
      if ( success ) {
        resolve( @{ @"removed": @( removeCount ), @"requested": @( ids.count ) } );
      } else {
        reject( @"ALBUM_REMOVE_FAILED",
          [NSString stringWithFormat:@"removing %lu asset(s) from \"%@\" failed: %@",
            ( unsigned long )removeCount, title, error.localizedDescription ?: @"unknown"],
          error );
      }
    }];
  } );
}

// Of these ph:// URIs, the ones whose asset is still in the library, so a
// photo deleted while its observation was unfaved can be put back when it is
// faved again. Rejects unless access is full: under limited access the fetch
// leaves out every photo the user didn't pick, which would read as deleted.
RCT_EXPORT_METHOD( existingAssets
                  : ( NSArray<NSString *> * )phUris resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  PHAuthorizationStatus status;
  if ( @available( iOS 14.0, * ) ) {
    status = [PHPhotoLibrary authorizationStatusForAccessLevel:PHAccessLevelReadWrite];
  } else {
    status = [PHPhotoLibrary authorizationStatus];
  }
  if ( status != PHAuthorizationStatusAuthorized ) {
    reject( @"PHOTOS_ACCESS_NOT_FULL",
      [NSString stringWithFormat:@"photo library access is %ld, not full", ( long )status], nil );
    return;
  }
  NSMutableArray<NSString *> *ids = [NSMutableArray array];
  for ( NSString *u in ( phUris ?: @[] ) ) {
    [ids addObject:( [u hasPrefix:@"ph://"] ? [u substringFromIndex:5] : u )];
  }
  NSMutableArray<NSString *> *existing = [NSMutableArray array];
  if ( ids.count > 0 ) {
    for ( PHAsset *asset in [PHAsset fetchAssetsWithLocalIdentifiers:ids options:nil] ) {
      [existing addObject:[@"ph://" stringByAppendingString:asset.localIdentifier]];
    }
  }
  resolve( existing );
}

// Matches the ph:// branch's highQualityDecode threshold in createThumbnail:
// below this, a request is a grid tile that wants speed; at or above it, only
// the Group Photos crop overlay is asking, and it wants real detail.
static const CGFloat kFileHighQualityMinPixel = 8192;

// Scales an already-decoded image down to maxPixel on its longest side, so
// the safety valve in FULL_RESOLUTION_MAX_PIXEL (JS) still caps memory for a
// pathological source (a stitched panorama, say) even on the full-decode path.
static UIImage *clampToMaxPixel( UIImage *image, CGFloat maxPixel )
{
  CGFloat longest = MAX( image.size.width * image.scale, image.size.height * image.scale );
  if ( longest <= maxPixel ) return image;
  CGFloat scale = maxPixel / longest;
  CGSize newSize = CGSizeMake( image.size.width * scale, image.size.height * scale );
  UIGraphicsImageRendererFormat *format = [UIGraphicsImageRendererFormat preferredFormat];
  format.scale = 1;
  UIGraphicsImageRenderer *renderer =
    [[UIGraphicsImageRenderer alloc] initWithSize:newSize format:format];
  return [renderer imageWithActions:^( UIGraphicsImageRendererContext *context ) {
    [image drawInRect:CGRectMake( 0, 0, newSize.width, newSize.height )];
  }];
}

// EXIF orientation of an image source, as a UIImageOrientation.
// CGImageSourceCreateImageAtIndex hands back the pixels exactly as they are
// stored, with none of the rotation the EXIF tag asks for -- unlike the
// thumbnail path below, which applies it via kCGImageSourceCreateThumbnailWith
// Transform. Without this a portrait photo's full-resolution thumbnail came
// back on its side, so a Group Photos cell rotated the moment the
// full-resolution file replaced the thumbnail it was showing.
static UIImageOrientation orientationForImageSource( CGImageSourceRef src )
{
  NSDictionary *props =
    CFBridgingRelease( CGImageSourceCopyPropertiesAtIndex( src, 0, NULL ) );
  switch ( [props[(__bridge NSString *)kCGImagePropertyOrientation] intValue] ) {
    case 2:  return UIImageOrientationUpMirrored;
    case 3:  return UIImageOrientationDown;
    case 4:  return UIImageOrientationDownMirrored;
    case 5:  return UIImageOrientationLeftMirrored;
    case 6:  return UIImageOrientationRight;
    case 7:  return UIImageOrientationRightMirrored;
    case 8:  return UIImageOrientationLeft;
    default: return UIImageOrientationUp;
  }
}

// Loads an EXIF-oriented image downscaled to maxPixel on its longest side via
// ImageIO, which subsamples during decode instead of decoding the full
// resolution. Detection outputs normalized coords, so a downscaled input
// yields the same bounds at a fraction of the decode cost.
//
// CGImageSourceCreateThumbnailAtIndex is a speed-optimized API: for a RAW
// file (.CR3, etc.) it commonly hands back the file's embedded preview JPEG
// rather than truly demosaicing the sensor data, even with
// kCGImageSourceCreateThumbnailFromImageAlways set -- the dimensions can
// still match the sensor, but the actual detail is whatever quality the
// camera baked into that preview. That's what kept a RAW photo's crop
// overlay looking soft/pixelated no matter how high maxPixel was raised.
// At or above kFileHighQualityMinPixel, decode the image data directly
// instead of asking for a thumbnail.
// The image a container file is *of*. A HEIF container (Canon writes .HIF)
// holds several items -- thumbnails and previews alongside the photo -- and
// index 0 is whichever the file happens to list first, not necessarily the
// photo. Asking for index 0 is how a full-resolution request came back at the
// same small size as a tile-sized one: both were decoding the same embedded
// preview, and neither maxPixel could make it bigger.
static size_t primaryImageIndex( CGImageSourceRef src )
{
  size_t index = CGImageSourceGetPrimaryImageIndex( src );
  return index < CGImageSourceGetCount( src )
    ? index
    : 0;
}

// Pixel dimensions the file declares for that image, without decoding it, so a
// decode can be compared against what it should have produced.
static CGSize declaredImageSize( CGImageSourceRef src, size_t index )
{
  NSDictionary *props = (__bridge_transfer NSDictionary *)
    CGImageSourceCopyPropertiesAtIndex( src, index, NULL );
  return CGSizeMake(
    [props[(__bridge NSString *)kCGImagePropertyPixelWidth] doubleValue],
    [props[(__bridge NSString *)kCGImagePropertyPixelHeight] doubleValue]
  );
}

// The speed-optimized path: ImageIO subsamples during decode, and for a RAW
// file hands back the embedded preview the camera baked in.
static UIImage *thumbnailFromImageSource( CGImageSourceRef src, CGFloat maxPixel )
{
  NSDictionary *opts = @{
    (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
    (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform:   @YES,
    (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize:          @( maxPixel ),
  };
  CGImageRef cg = CGImageSourceCreateThumbnailAtIndex(
    src, primaryImageIndex( src ), (__bridge CFDictionaryRef)opts );
  if ( !cg ) return nil;
  UIImage *image = [UIImage imageWithCGImage:cg];
  CGImageRelease( cg );
  return image;
}

// failureReason, when the caller passes one, receives a short description of
// which step produced nothing, and what the file looked like to ImageIO.
// "Could not load image" was the same message whether the file had no decoder
// at all, decoded to an empty image, or drew nothing — three different bugs
// with three different fixes, and 1,137 lines of the Aug 6-19 app log that
// could not say which.
static UIImage *downscaledImageAtPath(
  NSString *path, CGFloat maxPixel, NSString **failureReason )
{
  NSURL *url = [NSURL fileURLWithPath:path];
  CGImageSourceRef src = CGImageSourceCreateWithURL( (__bridge CFURLRef)url, nil );
  if ( !src ) {
    if ( failureReason ) *failureReason = @"no image source for file";
    return nil;
  }
  // Copied, not borrowed: the source is released before these are used below.
  NSString *sourceType = [(__bridge NSString *)CGImageSourceGetType( src ) copy];
  size_t    imageCount = CGImageSourceGetCount( src );

  if ( maxPixel >= kFileHighQualityMinPixel ) {
    // Decode now rather than on first draw. Without this the CGImage that
    // comes back carries only a promise of pixels, and for a RAW original
    // (.CR3) that demosaic is first forced inside UIImageJPEGRepresentation --
    // by which point the image source it needs has been released and a failure
    // has nowhere to be reported. What landed on disk then was a JPEG
    // container with no image in it: 762 bytes, the same 762 bytes whichever
    // photo it came from, cached under that photo's key and undrawable from
    // then on. Decoding here turns that into a NULL we refuse to write.
    NSDictionary *fullOpts = @{
      (__bridge NSString *)kCGImageSourceShouldCacheImmediately: @YES,
    };
    CGImageRef full = CGImageSourceCreateImageAtIndex(
      src, primaryImageIndex( src ), (__bridge CFDictionaryRef)fullOpts );
    UIImage *image = full
      ? [UIImage imageWithCGImage:full scale:1 orientation:orientationForImageSource( src )]
      : nil;
    if ( full ) CGImageRelease( full );
    // kCGImageSourceShouldCacheImmediately is a hint the RAW decoder is free
    // to ignore, so draw the image here to actually materialize its pixels --
    // and do it while the image source is still alive, since releasing it
    // while the decode was still deferred is what left that decode with no
    // source.
    UIImage *decoded = image
      ? rasterizedImage( image )
      : nil;
    CFRelease( src );
    if ( !decoded ) {
      if ( failureReason ) {
        *failureReason = [NSString stringWithFormat:
          @"the full decode produced no image (type=%@, images=%zu)",
          sourceType ?: @"unknown", imageCount];
      }
      return nil;
    }
    return clampToMaxPixel( decoded, maxPixel );
  }

  UIImage *image = thumbnailFromImageSource( src, maxPixel );
  CFRelease( src );
  if ( !image && failureReason ) {
    *failureReason = [NSString stringWithFormat:
      @"thumbnail decode produced no image (type=%@, images=%zu)",
      sourceType ?: @"unknown", imageCount];
  }
  return image;
}

// Pixel dimensions of an image file as it displays (EXIF orientation applied),
// read out of the file's metadata without decoding it. React Native's
// Image.getSize answers the same question by loading and decoding the whole
// photo -- hundreds of milliseconds and a ~50MB allocation for a 12MP
// original. In the crop editor's preload that decode ran before subject
// detection could even start, so every photo was decoded twice before the
// spinner could come down.
RCT_EXPORT_METHOD( imageSize
                  : ( NSString * )inputPath resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( dispatch_get_global_queue( QOS_CLASS_USER_INITIATED, 0 ), ^{
    NSString *input = [inputPath stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    CGImageSourceRef src =
      CGImageSourceCreateWithURL( (__bridge CFURLRef)[NSURL fileURLWithPath:input], nil );
    if ( !src ) { reject( @"SIZE_FAILED", @"No image source for file", nil ); return; }
    NSDictionary *props = (__bridge_transfer NSDictionary *)
      CGImageSourceCopyPropertiesAtIndex( src, primaryImageIndex( src ), NULL );
    CFRelease( src );
    CGFloat width  = [props[(__bridge NSString *)kCGImagePropertyPixelWidth] doubleValue];
    CGFloat height = [props[(__bridge NSString *)kCGImagePropertyPixelHeight] doubleValue];
    if ( width <= 0 || height <= 0 ) {
      reject( @"SIZE_FAILED", @"File declares no pixel dimensions", nil );
      return;
    }
    // Orientations 5-8 lay the photo on its side, so what the file stores is
    // the transpose of how it displays -- and how it displays is the frame
    // every crop is expressed against.
    NSInteger orientation =
      [props[(__bridge NSString *)kCGImagePropertyOrientation] integerValue];
    if ( orientation >= 5 && orientation <= 8 ) {
      CGFloat sideways = width;
      width  = height;
      height = sideways;
    }
    resolve( @{ @"width": @( width ), @"height": @( height ) } );
  } );
}

RCT_EXPORT_METHOD( detectSubjectBounds
                  : ( NSString * )inputPath resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  // Off the shared method queue: this is what the crop editor's spinner
  // waits on, so it must not queue behind a crop write or a grid's
  // thumbnails. See heavyImageQueue above.
  dispatch_async( subjectDetectionQueue( ), ^{
    NSString *input = [inputPath stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    UIImage  *image = downscaledImageAtPath( input, kSubjectDetectionMaxPixel, NULL )
      ?: [UIImage imageWithContentsOfFile:input];
    if ( !image ) { resolve( [NSNull null] ); return; }

    SubjectTrialRun cpu = { 0 };
    NSDictionary *bounds = withCoreMLReports( detectSubjectBoundsForImage( image, &cpu ) );
    resolve( bounds ?: [NSNull null] );
    tryCoreML( image, cpu );
  } );
}

// detectSubjectBounds for a web photo the app is showing, or downloading ahead
// of showing it, read from the image cache rather than from a second, smaller
// download. Decoded at the size of iNaturalist's "large" copy, which that
// download was, and which the detector scores no better on. Resolves with the
// size it was decoded at, and the bounds or null; rejects when the photo can't
// be loaded or decoded.
RCT_EXPORT_METHOD( detectSubjectInPhoto
                  : ( NSString * )uri resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  NSURL *url = [NSURL URLWithString:uri];
  if ( !url ) { reject( @"LOAD_FAILED", @"Not a URL", nil ); return; }
  INatLoadPhotoData( url, ^( NSData *data ) {
    if ( !data ) { reject( @"LOAD_FAILED", @"Could not load the photo", nil ); return; }
    dispatch_async( subjectDetectionQueue( ), ^{
      CGImageSourceRef src = CGImageSourceCreateWithData( (__bridge CFDataRef)data, NULL );
      UIImage *image = src
        ? thumbnailFromImageSource( src, kSubjectDetectionMaxPixel )
        : nil;
      if ( src ) CFRelease( src );
      if ( !image ) { reject( @"DECODE_FAILED", @"Could not decode the photo", nil ); return; }
      SubjectTrialRun cpu = { 0 };
      NSDictionary *bounds = withCoreMLReports( detectSubjectBoundsForImage( image, &cpu ) );
      resolve( @{
        @"imageWidth":  @( CGImageGetWidth( image.CGImage ) ),
        @"imageHeight": @( CGImageGetHeight( image.CGImage ) ),
        @"bounds":      bounds ?: [NSNull null],
      } );
      tryCoreML( image, cpu );
    } );
  } );
}

// Whether JPEG data is something a decoder will actually open, checked the
// same way React Native's image loader checks it. Encoding a UIImage whose
// CGImage decodes lazily (a RAW original's, say) can hand back a file that is
// nothing but JPEG headers and tables — a fixed ~760 bytes, no image in it —
// and nothing upstream notices, because the encode "succeeded".
static BOOL jpegDataIsDecodable( NSData *data )
{
  if ( data.length == 0 ) return NO;
  UIImage *decoded = [UIImage imageWithData:data];
  return decoded != nil && decoded.size.width > 0 && decoded.size.height > 0;
}

// Longest side a rasterization is allowed to allocate a bitmap for. Well above
// any camera photo, and four bytes a pixel at this size is already 256MB, so a
// pathological source (a stitched panorama, say) can't take the app down.
static const CGFloat kMaxRasterizePixel = 8192;

// Draws the image into a fresh opaque RGB bitmap of the given size, forcing any
// deferred decode to happen now (and against the source data, which is still
// around) rather than inside the JPEG encoder. drawRect is in the bitmap's own
// coordinates, so a caller wanting one region of the image can offset the whole
// frame rather than materialize it and crop.
static UIImage *drawnImage( UIImage *image, size_t width, size_t height, CGRect drawRect )
{
  if ( width < 1 || height < 1 ) return nil;

  // The image's own colour space rather than device RGB, which clipped every
  // wide-gamut photo to sRGB on the way through.
  CGColorSpaceRef space = drawingColorSpaceFor( image.CGImage );
  // No alpha channel, so the JPEG encoder gets an opaque bitmap.
  CGContextRef ctx = CGBitmapContextCreate(
    NULL, width, height, 8, 0, space,
    kCGImageAlphaNoneSkipFirst | kCGBitmapByteOrder32Little
  );
  CGColorSpaceRelease( space );
  if ( !ctx ) return nil;

  // drawInRect: is what bakes the image's EXIF orientation in, and it expects
  // UIKit's top-left origin rather than the bitmap context's bottom-left one.
  CGContextTranslateCTM( ctx, 0, height );
  CGContextScaleCTM( ctx, 1, -1 );
  UIGraphicsPushContext( ctx );
  [image drawInRect:drawRect];
  UIGraphicsPopContext( );

  CGImageRef cg = CGBitmapContextCreateImage( ctx );
  CGContextRelease( ctx );
  if ( !cg ) return nil;
  UIImage *drawn = [UIImage imageWithCGImage:cg];
  CGImageRelease( cg );
  return drawn;
}

// The whole image, drawn at its own size (capped so a pathological source
// can't allocate its way out of memory).
static UIImage *rasterizedImage( UIImage *image )
{
  CGSize size = CGSizeMake( image.size.width * image.scale, image.size.height * image.scale );
  CGFloat longest = MAX( size.width, size.height );
  if ( longest > kMaxRasterizePixel ) {
    CGFloat scale = kMaxRasterizePixel / longest;
    size = CGSizeMake( size.width * scale, size.height * scale );
  }
  if ( size.width < 1 || size.height < 1 ) return nil;
  return drawnImage(
    image, (size_t)size.width, (size_t)size.height,
    CGRectMake( 0, 0, (size_t)size.width, (size_t)size.height ) );
}

// JPEG data for a thumbnail, or nil if this image can't be encoded into one a
// decoder will open. An unopenable thumbnail is worse than none: it is cached
// on disk under the photo's key and served to every cell that asks for it from
// then on. It left Group Photos cells showing an invisible crop overlay whose
// pinch gesture appeared dead and whose subject detection never returned.
static NSData *encodedThumbnailData( UIImage *image, NSString **reason )
{
  NSData *data = UIImageJPEGRepresentation( image, 0.8 );
  if ( jpegDataIsDecodable( data ) ) return data;
  UIImage *rasterized = rasterizedImage( image );
  data = rasterized ? UIImageJPEGRepresentation( rasterized, 0.8 ) : nil;
  if ( jpegDataIsDecodable( data ) ) return data;
  if ( reason ) *reason = @"Could not encode thumbnail";
  return nil;
}

// Writes a downscaled JPEG thumbnail (maxPixel px on the longest side) of a
// device photo to outputPath, so a photo grid can scroll without decoding
// full-resolution originals into every cell. ph:// PHAssets go through
// PHImageManager: grid-tile requests use only renditions already on the
// device and never an iCloud download, but the crop overlay's high-quality
// request (see highQualityDecode below) will fetch the original from iCloud
// if that's what it takes to get real full-resolution detail; file:// paths
// use ImageIO subsampling. Resolves a file:// uri, or rejects on failure.
RCT_EXPORT_METHOD( createThumbnail
                  : ( NSString * )inputPath maxPixel
                  : ( nonnull NSNumber * )maxPixel outputPath
                  : ( NSString * )outputPath resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  // Off the shared method queue: a grid can ask for hundreds of these,
  // and they used to delay every other call to this module. See
  // heavyImageQueue above.
  dispatch_async( thumbnailQueue( ), ^{
    NSString *output = [outputPath stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    CGFloat   maxDim = [maxPixel floatValue];

    void (^writeThumbnailData)( NSData * ) = ^( NSData *data ) {
      [[NSFileManager defaultManager]
        createDirectoryAtPath:[output stringByDeletingLastPathComponent]
        withIntermediateDirectories:YES attributes:nil error:nil];
      if ( ![data writeToFile:output atomically:YES] ) {
        reject( @"THUMBNAIL_FAILED", @"Could not write thumbnail", nil ); return;
      }
      INatNoteFileWrite( @"thumbnail", data.length );
      resolve( [NSString stringWithFormat:@"file://%@", output] );
    };
    void (^writeThumbnail)( UIImage * ) = ^( UIImage *image ) {
      if ( !image ) { reject( @"THUMBNAIL_FAILED", @"Could not load image", nil ); return; }
      NSString *encodeFailure = nil;
      NSData   *data          = encodedThumbnailData( image, &encodeFailure );
      if ( !data ) {
        reject( @"THUMBNAIL_FAILED", encodeFailure ?: @"Could not encode thumbnail", nil );
        return;
      }
      writeThumbnailData( data );
    };

    if ( [inputPath hasPrefix:@"ph://"] ) {
      NSString *localId = [inputPath substringFromIndex:5];
      PHAsset *asset =
        [PHAsset fetchAssetsWithLocalIdentifiers:@[localId] options:nil].firstObject;
      if ( !asset ) { reject( @"THUMBNAIL_FAILED", @"PHAsset not found", nil ); return; }

      // A grid tile asks for a few hundred px and wants it fast; the Group
      // Photos crop overlay asks for this same method at a size comfortably
      // above any camera photo (see FULL_RESOLUTION_MAX_PIXEL in
      // GroupPhotoCropImage.tsx) because it wants the actual original detail to
      // crop into. Fast/Opportunistic optimizes for speed over matching the
      // requested size, so at that size it was handing back whatever smaller
      // cached preview Photos already had -- the crop overlay's "full
      // resolution" request was silently getting a soft, low-quality rendition
      // no matter how high the JS-side cap was raised.
      BOOL highQualityDecode = maxDim >= kFileHighQualityMinPixel;

      PHImageRequestOptions *opts = [[PHImageRequestOptions alloc] init];
      // Never wait on iCloud for a grid tile. Asking for the high-quality format
      // over the network downloads the full-resolution original, which for an
      // offloaded asset takes tens of seconds — and since a handful of these
      // occupy every slot of the generation queue, a screen full of old photos
      // (Delete Unfaved is nothing but old photos) simply never renders. The
      // locally cached rendition Photos keeps for offloaded assets is what the
      // Photos app itself shows in its grid, and it is plenty for a tile.
      //
      // The crop overlay is the opposite case: it's one deliberate request the
      // user is actively waiting on to frame a crop, not one of hundreds in a
      // scroll list, and ResizeModeExact/HighQualityFormat can't produce real
      // full-resolution detail from a local rendition that was never that big
      // to begin with -- for an optimized/offloaded asset, disallowing network
      // access there just serves the same soft preview the tile path uses.
      opts.networkAccessAllowed = highQualityDecode;
      opts.deliveryMode         = highQualityDecode
        ? PHImageRequestOptionsDeliveryModeHighQualityFormat
        : PHImageRequestOptionsDeliveryModeOpportunistic;
      opts.resizeMode           = highQualityDecode
        ? PHImageRequestOptionsResizeModeExact
        : PHImageRequestOptionsResizeModeFast;

      __block BOOL     handled       = NO;
      __block UIImage *degradedImage = nil;
      [[PHImageManager defaultManager]
        requestImageForAsset:asset
        targetSize:CGSizeMake( maxDim, maxDim )
        // Always the whole frame. AspectFill crops to a square, and the Group
        // Photos crop overlay builds a cell out of this same tile-sized file: it
        // measures it for the photo's aspect ratio, detects the subject in it,
        // and draws it under the crop box. A square-cropped thumbnail makes every
        // one of those describe a different frame from the original the crop is
        // finally applied to, and a cell framed at the wrong aspect ratio is
        // translated off by the difference -- far enough, for a tightly framed
        // subject, to leave nothing on screen but the overlay's black backdrop.
        // A square grid tile is unaffected: it draws its thumbnail with
        // resizeMode cover, which crops to the square at draw time, and the
        // uncropped frame is fewer pixels rather than more.
        contentMode:PHImageContentModeAspectFit
        options:opts
        resultHandler:^( UIImage *result, NSDictionary *info ) {
          if ( handled ) return;
          // Opportunistic delivery calls back twice when the full-quality
          // rendition isn't loaded: a cached low-res thumbnail first, then the
          // real one. Hold the low-res one and prefer whatever follows, but fall
          // back to it if nothing does — that's an offloaded asset, whose
          // original isn't on this device and isn't worth fetching for a tile.
          if ( [info[PHImageResultIsDegradedKey] boolValue] ) {
            if ( result ) degradedImage = result;
            return;
          }
          handled = YES;
          writeThumbnail( result ?: degradedImage );
        }];
      return;
    }

    NSString *input = [inputPath stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    __block NSString *failureReason = nil;
    __block NSString *encodeFailure = nil;
    __block UIImage  *image         = nil;
    __block NSData   *data          = nil;
    int attempts = withRawDecodeRetries( input, ^BOOL {
      NSString *decodeFailure = nil;
      NSString *encodeError   = nil;
      image = downscaledImageAtPath( input, maxDim, &decodeFailure );
      data  = image
        ? encodedThumbnailData( image, &encodeError )
        : nil;
      failureReason = decodeFailure;
      encodeFailure = encodeError;
      return data != nil;
    } );
    if ( !image ) {
      // The file's size distinguishes a file that never finished copying from a
      // whole one this build simply cannot decode.
      unsigned long long bytes = [[[NSFileManager defaultManager]
        attributesOfItemAtPath:input error:nil] fileSize];
      reject( @"THUMBNAIL_FAILED", [NSString stringWithFormat:@"%@, %llu bytes, attempts %d",
        failureReason ?: @"Could not load image", bytes, attempts], nil );
      return;
    }
    if ( !data ) {
      reject( @"THUMBNAIL_FAILED", [NSString stringWithFormat:@"%@, attempts %d",
        encodeFailure ?: @"Could not encode thumbnail", attempts], nil );
      return;
    }
    writeThumbnailData( data );
  } );
}

// The photo decoded now by ImageIO, in whatever pixel format its decoder
// produces, with its EXIF orientation attached. prepareCropSource draws this
// rather than the lazy image so its log can split the draw stage into the
// decode and the conversion into an 8-bit sRGB bitmap: a 32MP 10-bit HDR PQ
// HEIF (what a Canon writes as .HIF) took ~2s in that stage, against ~0.4s to
// crop the same file through ImageIO without converting it. info receives the
// decoded format: bits per component and pixel, colour space, whether its
// transfer function is HDR (PQ or HLG), and toSDR where the decoder was asked
// to tone-map it to SDR.
//
// Returns nil, having decoded nothing, unless the header says it is the same
// picture as expected -- the image UIImage loaded, whose size the crop is
// expressed in -- so a mismatch costs no second decode.
static UIImage *eagerlyDecodedImageAtPath(
  NSString *path, UIImage *expected, NSMutableDictionary *info )
{
  CGImageSourceRef src =
    CGImageSourceCreateWithURL( (__bridge CFURLRef)[NSURL fileURLWithPath:path], nil );
  if ( !src ) return nil;
  size_t             index       = primaryImageIndex( src );
  UIImageOrientation orientation = orientationForImageSource( src );
  CGSize             declared    = declaredImageSize( src, index );
  BOOL sideways = orientation == UIImageOrientationLeft
    || orientation == UIImageOrientationRight
    || orientation == UIImageOrientationLeftMirrored
    || orientation == UIImageOrientationRightMirrored;
  CGSize oriented = sideways
    ? CGSizeMake( declared.height, declared.width )
    : declared;
  if ( expected.scale != 1
    || expected.imageOrientation != orientation
    || !CGSizeEqualToSize( oriented, expected.size ) ) {
    CFRelease( src );
    return nil;
  }
  NSMutableDictionary *options = [@{
    (__bridge NSString *)kCGImageSourceShouldCacheImmediately: @YES,
  } mutableCopy];
  // A deeper-than-8-bit photo (the 10-bit HDR PQ HEIFs above) is tone-mapped
  // to SDR by the decoder itself, rather than left in PQ for the draw into the
  // 8-bit bitmap to tone-map pixel by pixel: that draw was 2-5s of every such
  // photo's prepare (stageMs.convert), and the first photo of a bulk crop,
  // which nothing can preload, waited the whole of it. Same pixel dimensions
  // either way; only the cropper's display copy is affected, not the crop.
  NSDictionary *props =
    CFBridgingRelease( CGImageSourceCopyPropertiesAtIndex( src, index, NULL ) );
  if ( @available( iOS 17.0, * ) ) {
    if ( [props[(__bridge NSString *)kCGImagePropertyDepth] intValue] > 8 ) {
      options[(__bridge NSString *)kCGImageSourceDecodeRequest] =
        (__bridge NSString *)kCGImageSourceDecodeToSDR;
      info[@"toSDR"] = @YES;
    }
  }
  CGImageRef cg = CGImageSourceCreateImageAtIndex( src, index,
    (__bridge CFDictionaryRef)options );
  CFRelease( src );
  if ( !cg ) return nil;
  if ( CGImageGetWidth( cg ) != (size_t)declared.width
    || CGImageGetHeight( cg ) != (size_t)declared.height ) {
    CGImageRelease( cg );
    return nil;
  }
  info[@"bpc"] = @( CGImageGetBitsPerComponent( cg ) );
  info[@"bpp"] = @( CGImageGetBitsPerPixel( cg ) );
  CGColorSpaceRef space = CGImageGetColorSpace( cg );
  if ( space ) {
    NSString *name = CFBridgingRelease( CGColorSpaceCopyName( space ) );
    if ( name ) info[@"space"] = name;
    info[@"hdr"] = @( CGColorSpaceUsesITUR_2100TF( space ) );
  }
  UIImage *image = [UIImage imageWithCGImage:cg scale:1 orientation:orientation];
  CGImageRelease( cg );
  return image;
}

// Writes the photo as detectSubjectBounds sees it, to train the detector on: at
// detection size, with none of the original's metadata (importCropSamples.ts).
RCT_EXPORT_METHOD( saveDetectionCopy
                  : ( NSString * )inputPath outputPath
                  : ( NSString * )outputPath resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( photoSaveQueue( ), ^{
    NSString *input  = [inputPath  stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    NSString *output = [outputPath stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    __block NSData *data = nil;
    withRawDecodeRetries( input, ^BOOL {
      UIImage *image = downscaledImageAtPath( input, kSubjectDetectionMaxPixel, NULL );
      data = image ? encodedThumbnailData( image, NULL ) : nil;
      return data != nil;
    } );
    if ( !data ) {
      reject( @"DETECTION_COPY_FAILED", @"Could not decode or encode image", nil );
      return;
    }
    NSError *error = nil;
    if ( ![data writeToFile:output options:NSDataWritingAtomic error:&error] ) {
      reject( @"DETECTION_COPY_FAILED", error.localizedDescription, error );
      return;
    }
    INatNoteFileWrite( @"detectionCopy", data.length );
    resolve( nil );
  } );
}

// Everything the crop editor needs from a photo, out of a single decode of it:
// the pixel dimensions a decoder actually produces, a display-sized JPEG for
// React Native to draw, and the subject bounds. The editor used to take these
// from three separate decodes of the same file -- Image.getSize, then
// detectSubjectBounds, then RN's own <Image> -- which for the 27MB CR3s a bulk
// crop is made of was most of the wait between photos.
//
// The dimensions are the ones [UIImage imageWithContentsOfFile:] reports, which
// is the same load cropImage does, so they describe the pixel space the crop is
// finally applied in. For a camera raw that is the preview the camera embedded,
// several times smaller than the sensor size the file's metadata declares.
RCT_EXPORT_METHOD( prepareCropSource
                  : ( NSString * )inputPath maxPixel
                  : ( nonnull NSNumber * )maxPixel outputPath
                  : ( NSString * )outputPath detectSubject
                  : ( nonnull NSNumber * )detectSubject resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  // Where a slow prepare's time went: waiting for the queue, waiting for the
  // raw decode lock, or the decode, encode and write themselves.
  NSTimeInterval calledAt = [NSDate timeIntervalSinceReferenceDate];
  dispatch_async( cropPrepareQueue( ), ^{
    uint64_t startFreeMB = freeMB( );
    long long startFootprintMB = footprintMB( );
    NSTimeInterval startedAt = [NSDate timeIntervalSinceReferenceDate];
    NSString *input  = [inputPath  stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    NSString *output = [outputPath stringByReplacingOccurrencesOfString:@"file://" withString:@""];

    __block NSTimeInterval lockedAt = 0;
    __block int       drawMs        = 0;
    // drawMs split in two where the photo was decoded up front (see
    // eagerlyDecodedImageAtPath); -1 where it wasn't, and drawMs is both.
    __block int       decodeMs      = -1;
    __block int       convertMs     = -1;
    // Raws keep the lazy decode they have always had: their retries and lock
    // are tuned to it, and what UIImage loads for them is the embedded preview.
    BOOL              raw           = isCameraRawFile( input );
    // A HEIC is drawn by the cropper as it is: the decode below only feeds
    // detection, so it is drawn at detection size and no display file is
    // encoded or written.
    BOOL              heif          = !raw && isHeifFile( input );
    // So is a JPEG, once its decode is known to be the picture UIImage loaded.
    // Its display file was a full-resolution re-encode at quality 0.8: a worse
    // copy of what React Native draws from the original anyway, and most of
    // the crop editor's disk writes (8.1 GB at 162 MB/min, MetricKit builds
    // 1126-1203, every logged prepare a JPEG) plus ~190 ms of encode a photo.
    BOOL              jpeg          = !raw && !heif
      && [imageFileType( input ) conformsToType:UTTypeJPEG];
    // And a GIF, which only the file itself plays.
    BOOL              gif           = !raw && !heif && !jpeg
      && [imageFileType( input ) conformsToType:UTTypeGIF];
    __block BOOL      drawsOriginal = heif || gif;
    NSMutableDictionary *decodedInfo = [NSMutableDictionary dictionary];
    __block int       encodeMs      = 0;
    __block BOOL      loaded        = NO;
    __block CGFloat   width         = 0;
    __block CGFloat   height        = 0;
    __block UIImage  *display       = nil;
    __block NSData   *data          = nil;
    __block NSString *encodeFailure = nil;
    int attempts = withRawDecodeRetries( input, ^BOOL {
    if ( !lockedAt ) lockedAt = [NSDate timeIntervalSinceReferenceDate];
    // Lazy: this reads the header, and the draw below is what reads the pixels.
    UIImage *image = [UIImage imageWithContentsOfFile:input];
    loaded = image && image.size.width > 0 && image.size.height > 0;
    if ( !loaded ) return YES;
    width  = image.size.width  * image.scale;
    height = image.size.height * image.scale;

    // The one decode, drawn into a bitmap kept for what follows: both the
    // display JPEG and the detector read these pixels. Encoding the lazy image
    // instead left it undecoded, so detection's downscale below decoded the
    // raw a second time -- outside the raw decode lock, alongside the previous
    // photo's crop.
    NSTimeInterval drawStarted = [NSDate timeIntervalSinceReferenceDate];
    UIImage *drawSource = image;
    if ( !raw ) {
      // Only where it is the same picture UIImage loaded, the one width and
      // height above describe and cropImage crops; otherwise draw as before.
      UIImage *decoded = eagerlyDecodedImageAtPath( input, image, decodedInfo );
      decodedInfo[@"eager"] = @( decoded != nil );
      if ( decoded ) {
        drawSource = decoded;
        decodeMs = (int)( ( [NSDate timeIntervalSinceReferenceDate] - drawStarted ) * 1000 );
      }
      // decoded is nil where it isn't the picture UIImage loaded
      drawsOriginal = heif || gif || ( jpeg && decoded );
    }
    NSTimeInterval convertStarted = [NSDate timeIntervalSinceReferenceDate];
    display = rasterizedImage( clampToMaxPixel( drawSource,
      drawsOriginal ? kSubjectDetectionMaxPixel : [maxPixel floatValue] ) );
    drawSource = nil;
    NSTimeInterval encodeStarted = [NSDate timeIntervalSinceReferenceDate];
    drawMs  = (int)( ( encodeStarted - drawStarted ) * 1000 );
    if ( decodeMs >= 0 ) {
      convertMs = (int)( ( encodeStarted - convertStarted ) * 1000 );
    }
    if ( drawsOriginal ) {
      encodeFailure = display ? nil : @"Could not draw image";
      return display != nil;
    }
    NSString *decodeEncodeFailure = nil;
    data    = display
      ? encodedThumbnailData( display, &decodeEncodeFailure )
      : nil;
    encodeMs = (int)( ( [NSDate timeIntervalSinceReferenceDate] - encodeStarted ) * 1000 );
    encodeFailure = display ? decodeEncodeFailure : @"Could not draw image";
    return data != nil;
    } );
    if ( !loaded ) {
      // A missing file, a partial copy, and a whole one with no decoder are
      // three different bugs.
      NSDictionary *attrs = [[NSFileManager defaultManager]
        attributesOfItemAtPath:input error:nil];
      reject( @"PREPARE_FAILED", attrs
        ? [NSString stringWithFormat:@"Could not load image, %llu bytes", [attrs fileSize]]
        : @"Could not load image, file missing", nil );
      return;
    }
    if ( !data && !( drawsOriginal && display ) ) {
      reject( @"PREPARE_FAILED", [NSString stringWithFormat:@"%@; attempts: %d",
        encodeFailure ?: @"unknown", attempts], nil );
      return;
    }
    [[NSFileManager defaultManager]
      createDirectoryAtPath:[output stringByDeletingLastPathComponent]
      withIntermediateDirectories:YES attributes:nil error:nil];
    NSTimeInterval writeStarted = [NSDate timeIntervalSinceReferenceDate];
    NSError *writeError = nil;
    if ( !drawsOriginal && ![data writeToFile:output options:NSDataWritingAtomic error:&writeError] ) {
      reject( @"PREPARE_FAILED", [NSString stringWithFormat:
        @"Could not write display image (freeDiskMB=%llu): %@", freeDiskMB( ),
        writeError.localizedDescription], nil );
      return;
    }
    if ( !drawsOriginal ) INatNoteFileWrite( @"cropDisplay", data.length );
    int writeMs = (int)( ( [NSDate timeIntervalSinceReferenceDate] - writeStarted ) * 1000 );

    // What was drawn, from the header alone (no second decode): draw is most of
    // a slow prepare, and its cost depends on the format, the bit depth and the
    // pixel count, none of which the log otherwise says.
    NSMutableDictionary *source = [NSMutableDictionary dictionary];
    source[@"bytes"] = @( [[[NSFileManager defaultManager]
      attributesOfItemAtPath:input error:nil] fileSize] );
    CGImageSourceRef headerSrc =
      CGImageSourceCreateWithURL( (__bridge CFURLRef)[NSURL fileURLWithPath:input], nil );
    if ( headerSrc ) {
      NSString *type = (__bridge NSString *)CGImageSourceGetType( headerSrc );
      if ( type ) source[@"type"] = type;
      NSDictionary *props =
        CFBridgingRelease( CGImageSourceCopyPropertiesAtIndex( headerSrc, 0, NULL ) );
      id depth   = props[(__bridge NSString *)kCGImagePropertyDepth];
      id profile = props[(__bridge NSString *)kCGImagePropertyProfileName];
      if ( depth ) source[@"depth"] = depth;
      if ( profile ) source[@"profile"] = profile;
      CFRelease( headerSrc );
    }
    [source addEntriesFromDictionary:decodedInfo];
    source[@"freeMB"] = @( startFreeMB );
    source[@"footprintMB"] = @( startFootprintMB );

    // Free the full-resolution pixels and their JPEG as soon as they're on disk,
    // keeping only what detection needs, so the next raw decode has room.
    data = nil;
    // Scaling the decoded bitmap already in hand, rather than reading the file
    // again at detection size: the bounds stay the ones the detector was tuned
    // for and the second decode is gone.
    UIImage *detectionImage = [detectSubject boolValue]
      ? clampToMaxPixel( display, kSubjectDetectionMaxPixel )
      : nil;
    display = nil;
    NSDictionary *bounds = detectionImage
      ? detectSubjectBoundsForImage( detectionImage, NULL )
      : nil;

    resolve( @{
      @"displayUri": [NSString stringWithFormat:@"file://%@", drawsOriginal ? input : output],
      @"width":      @( width ),
      @"height":     @( height ),
      @"bounds":     bounds ?: [NSNull null],
      @"source":        source,
      @"stageMs": @{
        @"queue":  @( (int)( ( startedAt - calledAt ) * 1000 ) ),
        @"lock":   @( (int)( ( lockedAt - startedAt ) * 1000 ) ),
        @"draw":    @( drawMs ),
        @"decode":  @( decodeMs ),
        @"convert": @( convertMs ),
        @"encode":  @( encodeMs ),
        @"write":  @( writeMs ),
      },
    } );
  } );
}

// How much more memory iOS will let this process allocate before it kills it.
// A run that dies with the app in the foreground, mid-native-call, is usually
// one iOS killed for memory — and nothing in the log could say so: the Aug 20
// offload died at "saving 13/29" two seconds after its last progress, with the
// app active, and left no other trace.
RCT_EXPORT_METHOD( availableMemoryBytes
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  resolve( @( (double)os_proc_available_memory( ) ) );
}

// ---- Memory snapshots -------------------------------------------------------
//
// iOS kills the app for memory without a crash report, and two Nov 20 kills
// climbed ~25 MB/s to the limit (Audio ID listening in the background; a
// minute into the camera) with only the total footprint on record. A snapshot
// says what the memory is and where it grew, as far as the process can see
// without Instruments:
// - the kernel's footprint ledgers: malloc and other anonymous memory
//   (internal), what of it iOS compressed, and the GPU/IOSurface, media
//   (capture, audio) and Neural Engine ledgers;
// - every VM region's dirty and compressed pages, totalled by the tag its
//   allocator gave it (malloc sizes, CoreGraphics images, IOSurfaces, CoreML,
//   ...), as vmmap/footprint do, with the change per tag since the last
//   snapshot;
// - the largest regions themselves, since one malloc_large region is one
//   allocation: a decoded 48 MP photo shows up as a ~186 MB region;
// - each malloc zone's bytes in use.

// Names for the VM tags in <mach/vm_statistics.h> that apps carry; anything
// else is logged by number.
static NSString *vmTagName( unsigned tag )
{
  switch ( tag ) {
    case 0: return @"untagged";
    case VM_MEMORY_MALLOC: return @"malloc";
    case VM_MEMORY_MALLOC_SMALL: return @"malloc_small";
    case VM_MEMORY_MALLOC_LARGE: return @"malloc_large";
    case VM_MEMORY_MALLOC_HUGE: return @"malloc_huge";
    case VM_MEMORY_REALLOC: return @"realloc";
    case VM_MEMORY_MALLOC_TINY: return @"malloc_tiny";
    case VM_MEMORY_MALLOC_LARGE_REUSABLE: return @"malloc_large_reusable";
    case VM_MEMORY_MALLOC_LARGE_REUSED: return @"malloc_large_reused";
#ifdef VM_MEMORY_MALLOC_NANO
    case VM_MEMORY_MALLOC_NANO: return @"malloc_nano";
#endif
#ifdef VM_MEMORY_MALLOC_MEDIUM
    case VM_MEMORY_MALLOC_MEDIUM: return @"malloc_medium";
#endif
    case VM_MEMORY_MACH_MSG: return @"mach_msg";
    case VM_MEMORY_IOKIT: return @"iokit";
    case VM_MEMORY_STACK: return @"stack";
    case VM_MEMORY_GUARD: return @"guard";
    case VM_MEMORY_DYLIB: return @"dylib";
    case VM_MEMORY_FOUNDATION: return @"foundation";
    case VM_MEMORY_COREGRAPHICS: return @"coregraphics";
    case VM_MEMORY_LAYERKIT: return @"coreanimation";
    case VM_MEMORY_CGIMAGE: return @"cgimage";
    case VM_MEMORY_COREGRAPHICS_DATA: return @"coregraphics_data";
    case VM_MEMORY_COREGRAPHICS_SHARED: return @"coregraphics_shared";
    case VM_MEMORY_COREGRAPHICS_FRAMEBUFFERS: return @"coregraphics_framebuffers";
    case VM_MEMORY_COREGRAPHICS_BACKINGSTORES: return @"coregraphics_backingstores";
    case VM_MEMORY_DYLD: return @"dyld";
    case VM_MEMORY_DYLD_MALLOC: return @"dyld_malloc";
    case VM_MEMORY_SQLITE: return @"sqlite";
    case VM_MEMORY_JAVASCRIPT_CORE: return @"javascriptcore";
    case VM_MEMORY_COREIMAGE: return @"coreimage";
    case VM_MEMORY_IMAGEIO: return @"imageio";
#ifdef VM_MEMORY_OS_ALLOC_ONCE
    case VM_MEMORY_OS_ALLOC_ONCE: return @"os_alloc_once";
#endif
#ifdef VM_MEMORY_LIBDISPATCH
    case VM_MEMORY_LIBDISPATCH: return @"libdispatch";
#endif
#ifdef VM_MEMORY_ACCELERATE
    case VM_MEMORY_ACCELERATE: return @"accelerate";
#endif
#ifdef VM_MEMORY_COREUI
    case VM_MEMORY_COREUI: return @"coreui";
#endif
#ifdef VM_MEMORY_RAWCAMERA
    case VM_MEMORY_RAWCAMERA: return @"rawcamera";
#endif
#ifdef VM_MEMORY_SWIFT_RUNTIME
    case VM_MEMORY_SWIFT_RUNTIME: return @"swift_runtime";
#endif
#ifdef VM_MEMORY_SWIFT_METADATA
    case VM_MEMORY_SWIFT_METADATA: return @"swift_metadata";
#endif
#ifdef VM_MEMORY_IOSURFACE
    case VM_MEMORY_IOSURFACE: return @"iosurface";
#endif
#ifdef VM_MEMORY_LIBNETWORK
    case VM_MEMORY_LIBNETWORK: return @"libnetwork";
#endif
#ifdef VM_MEMORY_AUDIO
    case VM_MEMORY_AUDIO: return @"audio";
#endif
#ifdef VM_MEMORY_VIDEOBITSTREAM
    case VM_MEMORY_VIDEOBITSTREAM: return @"videobitstream";
#endif
#ifdef VM_MEMORY_CM_MEMORYPOOL
    case VM_MEMORY_CM_MEMORYPOOL: return @"coremedia_pool";
#endif
#ifdef VM_MEMORY_CM_READCACHE
    case VM_MEMORY_CM_READCACHE: return @"coremedia_readcache";
#endif
#ifdef VM_MEMORY_IOACCELERATOR
    case VM_MEMORY_IOACCELERATOR: return @"ioaccelerator";
#endif
#ifdef VM_MEMORY_COREUI_CACHED_IMAGE_DATA
    case VM_MEMORY_COREUI_CACHED_IMAGE_DATA: return @"coreui_cached_images";
#endif
#ifdef VM_MEMORY_COLORSYNC
    case VM_MEMORY_COLORSYNC: return @"colorsync";
#endif
    default: return [NSString stringWithFormat:@"tag%u", tag];
  }
}

static NSNumber *roundedMB( uint64_t bytes )
{
  return @( round( bytes / 1048576.0 * 10 ) / 10 );
}

// Counts from the libraries that hold the most on browsing screens, so a
// climb can be put down to one: the map's tile layers (patched
// react-native-maps) and the image pipeline's prefetches and caches (patched
// faster-image). Read through the runtime, as the app doesn't import their
// modules. Off the main thread: the image counts wait for Nuke's queue.
static NSDictionary *nativeMemoryCounters( void )
{
  NSMutableDictionary *counters = [NSMutableDictionary new];
  NSDictionary<NSString *, NSString *> *sources = @{
    @"mapTiles": @"AIRMapUrlTileMemoryStats",
    @"images": @"FasterImageMemoryStats",
  };
  SEL statsSelector = NSSelectorFromString( @"stats" );
  for ( NSString *key in sources ) {
    Class source = NSClassFromString( sources[key] );
    if ( ![source respondsToSelector:statsSelector] ) continue;
    NSDictionary *( *stats )( id, SEL ) = (void *)[source methodForSelector:statsSelector];
    NSDictionary *value = stats( source, statsSelector );
    if ( [value isKindOfClass:[NSDictionary class]] ) counters[key] = value;
  }
  // Responses React Native's networking and other NSURLSession users keep in
  // memory: requests in flight are counted from JS, what they leave behind here
  NSURLCache *urlCache = NSURLCache.sharedURLCache;
  counters[@"urlCache"] = @{
    @"memoryMB": roundedMB( urlCache.currentMemoryUsage ),
    @"memoryLimitMB": roundedMB( urlCache.memoryCapacity ),
    @"diskMB": roundedMB( urlCache.currentDiskUsage ),
  };
  return counters;
}

// What the snapshot before this one counted per tag, for the growth since it
static NSDictionary<NSString *, NSNumber *> *lastTagBytes = nil;
static CFAbsoluteTime lastSnapshotAt = 0;

static NSDictionary *memorySnapshot( void )
{
  NSMutableDictionary *snapshot = [NSMutableDictionary new];
  snapshot[@"footprintMB"] = @( footprintMB( ) );
  snapshot[@"freeMB"] = @( freeMB( ) );

  task_vm_info_data_t    vm;
  mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
  if ( task_info( mach_task_self( ), TASK_VM_INFO, (task_info_t)&vm, &count ) == KERN_SUCCESS ) {
    NSMutableDictionary *ledgers = [@{
      @"internal": roundedMB( vm.internal ),
      @"compressed": roundedMB( vm.compressed ),
    } mutableCopy];
    // The tag ledgers are only filled in by kernels that keep them
    size_t filled = count * sizeof( natural_t );
    if ( filled >= offsetof( task_vm_info_data_t, ledger_tag_neural_footprint_compressed )
                   + sizeof( vm.ledger_tag_neural_footprint_compressed ) ) {
      ledgers[@"peakFootprint"] = roundedMB( vm.ledger_phys_footprint_peak );
      ledgers[@"graphics"] = roundedMB( vm.ledger_tag_graphics_footprint
                                        + vm.ledger_tag_graphics_footprint_compressed );
      ledgers[@"media"] = roundedMB( vm.ledger_tag_media_footprint
                                     + vm.ledger_tag_media_footprint_compressed );
      ledgers[@"neural"] = roundedMB( vm.ledger_tag_neural_footprint
                                      + vm.ledger_tag_neural_footprint_compressed );
      ledgers[@"network"] = roundedMB( vm.ledger_tag_network_nonvolatile
                                       + vm.ledger_tag_network_nonvolatile_compressed );
    }
    snapshot[@"ledgersMB"] = ledgers;
  }

  // Dirty plus compressed pages of every region, by tag. Clean memory (library
  // text, mapped files) isn't charged to the app, so only those pages count.
  NSMutableDictionary<NSString *, NSNumber *> *tagBytes = [NSMutableDictionary new];
  NSMutableDictionary<NSString *, NSNumber *> *tagRegions = [NSMutableDictionary new];
  NSMutableArray<NSDictionary *> *regions = [NSMutableArray new];
  vm_address_t address = 0;
  natural_t depth = 0;
  for ( int guard = 0; guard < 200000; guard++ ) {
    vm_size_t size = 0;
    vm_region_submap_info_data_64_t info;
    mach_msg_type_number_t infoCount = VM_REGION_SUBMAP_INFO_COUNT_64;
    if ( vm_region_recurse_64( mach_task_self( ), &address, &size, &depth,
                               (vm_region_recurse_info_t)&info, &infoCount ) != KERN_SUCCESS ) {
      break;
    }
    if ( info.is_submap ) {
      depth++;
      continue;
    }
    uint64_t bytes = (uint64_t)( info.pages_dirtied + info.pages_swapped_out ) * vm_page_size;
    if ( bytes > 0 ) {
      NSString *tag = vmTagName( info.user_tag );
      tagBytes[tag] = @( tagBytes[tag].unsignedLongLongValue + bytes );
      tagRegions[tag] = @( tagRegions[tag].integerValue + 1 );
      if ( bytes >= 8 * 1048576 ) {
        [regions addObject:@{ @"tag": tag, @"bytes": @( bytes ), @"size": @( size ) }];
      }
    }
    address += size;
  }

  NSArray<NSString *> *byBytes =
    [tagBytes keysSortedByValueUsingComparator:^( NSNumber *a, NSNumber *b ) {
      return [b compare:a];
    }];
  NSMutableArray *tags = [NSMutableArray new];
  for ( NSString *tag in byBytes ) {
    uint64_t bytes = tagBytes[tag].unsignedLongLongValue;
    if ( tags.count >= 12 || bytes < 4 * 1048576 ) break;
    [tags addObject:@{ @"tag": tag, @"mb": roundedMB( bytes ), @"regions": tagRegions[tag] }];
  }
  snapshot[@"tagsMB"] = tags;

  // Growth per tag since the last snapshot: the tags that went up most
  if ( lastTagBytes ) {
    NSMutableDictionary<NSString *, NSNumber *> *deltas = [NSMutableDictionary new];
    NSMutableSet *all = [NSMutableSet setWithArray:tagBytes.allKeys];
    [all addObjectsFromArray:lastTagBytes.allKeys];
    for ( NSString *tag in all ) {
      double delta = ( tagBytes[tag].doubleValue - lastTagBytes[tag].doubleValue ) / 1048576.0;
      if ( fabs( delta ) >= 8 ) deltas[tag] = @( round( delta ) );
    }
    snapshot[@"growthMB"] = deltas;
    snapshot[@"growthOverS"] = @( round( CFAbsoluteTimeGetCurrent( ) - lastSnapshotAt ) );
  }
  lastTagBytes = tagBytes;
  lastSnapshotAt = CFAbsoluteTimeGetCurrent( );

  // The largest regions: "malloc_large 186.0/186.0" is one 186 MB allocation
  [regions sortUsingComparator:^( NSDictionary *a, NSDictionary *b ) {
    return [b[@"bytes"] compare:a[@"bytes"]];
  }];
  NSMutableArray *largest = [NSMutableArray new];
  for ( NSDictionary *region in regions ) {
    if ( largest.count >= 10 ) break;
    [largest addObject:[NSString stringWithFormat:@"%@ %@/%@",
      region[@"tag"], roundedMB( [region[@"bytes"] unsignedLongLongValue] ),
      roundedMB( [region[@"size"] unsignedLongLongValue] )]];
  }
  snapshot[@"largestRegionsMB"] = largest;
  // How many regions of 150 MB and up: about one per full-size photo decoded
  NSUInteger huge = 0;
  for ( NSDictionary *region in regions ) {
    if ( [region[@"bytes"] unsignedLongLongValue] >= 150 * 1048576ull ) huge++;
  }
  snapshot[@"regionsOver150MB"] = @( huge );

  // Bytes in use per malloc zone (the default zone, and any a library made)
  vm_address_t *zoneAddresses = NULL;
  unsigned zoneCount = 0;
  if ( malloc_get_all_zones( mach_task_self( ), NULL, &zoneAddresses, &zoneCount )
       == KERN_SUCCESS ) {
    NSMutableDictionary *zones = [NSMutableDictionary new];
    for ( unsigned i = 0; i < zoneCount; i++ ) {
      malloc_zone_t *zone = (malloc_zone_t *)zoneAddresses[i];
      malloc_statistics_t stats = { 0 };
      malloc_zone_statistics( zone, &stats );
      if ( stats.size_in_use < 4 * 1048576 ) continue;
      NSString *name = zone->zone_name
        ? @( zone->zone_name )
        : [NSString stringWithFormat:@"zone%u", i];
      zones[name] = @{ @"inUseMB": roundedMB( stats.size_in_use ),
                       @"heldMB": roundedMB( stats.size_allocated ),
                       @"blocks": @( stats.blocks_in_use ) };
    }
    snapshot[@"mallocZones"] = zones;
  }
  snapshot[@"counters"] = nativeMemoryCounters( );
  return snapshot;
}

// Where the last snapshot taken at a high footprint is kept, so the launch
// after an out-of-memory kill can say what the killed session held.
static NSString *memorySnapshotPath( void )
{
  NSString *caches = NSSearchPathForDirectoriesInDomains(
    NSCachesDirectory, NSUserDomainMask, YES ).firstObject;
  return [caches stringByAppendingPathComponent:@"lastHighMemorySnapshot.json"];
}

// Snapshots run on their own queue: the region walk takes a few ms to tens
// of ms, and this module's shared method queue may be busy with a bulk crop.
static dispatch_queue_t memorySnapshotQueue( void )
{
  static dispatch_queue_t queue;
  static dispatch_once_t once;
  dispatch_once( &once, ^{
    queue = dispatch_queue_create( "org.inat.memorysnapshot", DISPATCH_QUEUE_SERIAL );
  } );
  return queue;
}

// The footprint (what iOS's memory limit is measured on) and what may still
// be allocated: cheap, for memoryWatermark.ts to sample often.
RCT_EXPORT_METHOD( memoryStats
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  resolve( @{
    @"footprintMB": @( footprintMB( ) ),
    @"freeMB":      @( freeMB( ) ),
  } );
}

// What iOS slows the phone down for, for startup_tti
// (src/sharedHelpers/startupPerformanceTracker.ts): the same build launched in
// 667 and 1,158 ms on Dec 31, and nothing said whether the phone was throttled.
RCT_EXPORT_METHOD( throttlingState
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  NSProcessInfo *info = NSProcessInfo.processInfo;
  NSString *thermalState = @"unknown";
  switch ( info.thermalState ) {
    case NSProcessInfoThermalStateNominal:  thermalState = @"nominal";  break;
    case NSProcessInfoThermalStateFair:     thermalState = @"fair";     break;
    case NSProcessInfoThermalStateSerious:  thermalState = @"serious";  break;
    case NSProcessInfoThermalStateCritical: thermalState = @"critical"; break;
  }
  resolve( @{
    @"lowPowerMode": @( info.lowPowerModeEnabled ),
    @"thermalState": thermalState,
  } );
}

// Bytes written since launch by what wrote them: the photo files written here,
// and faster-image's disk cache
static NSDictionary<NSString *, NSNumber *> *fileWriterTotals( void )
{
  NSMutableDictionary<NSString *, NSNumber *> *totals = [INatFileWriteTotals( ) mutableCopy];
  Class cacheWrites = NSClassFromString( @"FasterImageCacheWrites" );
  SEL   total       = NSSelectorFromString( @"totalBytes" );
  if ( [cacheWrites respondsToSelector:total] ) {
    NSNumber *( *totalBytes )( id, SEL ) = (void *)[cacheWrites methodForSelector:total];
    totals[@"imageCache"] = totalBytes( cacheWrites, total );
  }
  return totals;
}

// Bytes this process has written since launch, for perf_disk
// (src/sharedHelpers/diskWriteStats.ts). MetricKit reports disk writes per
// screen once a day and not what wrote them (My Observations 252 MB/min,
// PhotoLibrary 188 MB/min, Nov 29 - Dec 8). logicalMB counts what the app
// asked to write, as MetricKit's cumulativeLogicalWrites does; diskMB what
// reached storage. proc_pid_rusage's header (libproc.h) isn't in the iOS SDK,
// so it's looked up at run time; null where it can't be read.
typedef int ( *ProcPidRusageFn )( int pid, int flavor, rusage_info_t *buffer );

RCT_EXPORT_METHOD( diskWrites
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  static ProcPidRusageFn procPidRusage;
  static dispatch_once_t once;
  dispatch_once( &once, ^{
    procPidRusage = (ProcPidRusageFn)dlsym( RTLD_DEFAULT, "proc_pid_rusage" );
  } );
  struct rusage_info_v4 info;
  if ( !procPidRusage
       || procPidRusage( getpid( ), RUSAGE_INFO_V4, (rusage_info_t *)&info ) != 0 ) {
    resolve( [NSNull null] );
    return;
  }
  NSMutableDictionary *writes = [@{
    @"logicalMB": @( info.ri_logical_writes / 1048576.0 ),
    @"diskMB":    @( info.ri_diskio_byteswritten / 1048576.0 ),
    @"writers":   fileWriterTotals( ),
  } mutableCopy];
  // The GPU's time on the app's work so far, for the same split by screen:
  // MetricKit only gives a day's (80% of the time in the app on Dec 31)
  task_power_info_v2_data_t power = { 0 };
  mach_msg_type_number_t    count = TASK_POWER_INFO_V2_COUNT;
  if ( task_info( mach_task_self( ), TASK_POWER_INFO_V2, (task_info_t)&power, &count ) == KERN_SUCCESS ) {
    writes[@"gpuSec"] = @( power.gpu_energy.task_gpu_utilisation / 1e9 );
  }
  resolve( writes );
}

// What the app has downloaded and uploaded since this was first called, by kind
// of request, and what became of photos downloaded ahead (faster-image's
// FasterImagePrefetchUse), for perf_net (networkStats.ts)
RCT_EXPORT_METHOD( networkTotals
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  NSMutableDictionary *result = [NSMutableDictionary new];
  result[@"kinds"] = [[INatNetworkStats shared] totals];
  Class prefetchUse = NSClassFromString( @"FasterImagePrefetchUse" );
  SEL statsSelector = NSSelectorFromString( @"stats" );
  if ( [prefetchUse respondsToSelector:statsSelector] ) {
    NSDictionary *( *stats )( id, SEL ) = (void *)[prefetchUse methodForSelector:statsSelector];
    result[@"prefetch"] = stats( prefetchUse, statsSelector );
  }
  resolve( result );
}

// Just the library counters, for memoryWatermark.ts to sample with the
// footprint and say what changed when the footprint jumps
RCT_EXPORT_METHOD( memoryCounters
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( memorySnapshotQueue( ), ^{
    resolve( nativeMemoryCounters( ) );
  } );
}

// The full snapshot above. With `context` (what the app was doing, from JS),
// also keeps it on disk as the last high-memory snapshot of this launch.
RCT_EXPORT_METHOD( memorySnapshot
                  : ( NSDictionary * )context resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( memorySnapshotQueue( ), ^{
    NSMutableDictionary *snapshot = [memorySnapshot( ) mutableCopy];
    if ( context ) {
      NSMutableDictionary *saved = [snapshot mutableCopy];
      saved[@"context"] = context;
      saved[@"pid"] = @( getpid( ) );
      saved[@"at"] = @( [NSDate date].timeIntervalSince1970 * 1000 );
      NSData *json = [NSJSONSerialization dataWithJSONObject:saved options:0 error:nil];
      [json writeToFile:memorySnapshotPath( ) atomically:YES];
    }
    resolve( snapshot );
  } );
}

// The last high-memory snapshot of an earlier launch, then forgotten; null if
// there is none. pid tells it apart from this launch's.
RCT_EXPORT_METHOD( takePreviousMemorySnapshot
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( memorySnapshotQueue( ), ^{
    NSData *data = [NSData dataWithContentsOfFile:memorySnapshotPath( )];
    NSDictionary *saved = data
      ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil]
      : nil;
    if ( ![saved isKindOfClass:[NSDictionary class]] || [saved[@"pid"] intValue] == getpid( ) ) {
      resolve( [NSNull null] );
      return;
    }
    [[NSFileManager defaultManager] removeItemAtPath:memorySnapshotPath( ) error:nil];
    resolve( saved );
  } );
}

// A source file's metadata for a JPEG redrawn in another colour space: 1 is
// sRGB in Exif, 65535 anything else.
static NSDictionary *metadataForColorSpace( NSDictionary *props, BOOL sRGB )
{
  NSMutableDictionary *metadata = [NSMutableDictionary dictionaryWithDictionary:props ?: @{}];
  NSString            *exifKey  = (__bridge NSString *)kCGImagePropertyExifDictionary;
  NSMutableDictionary *exif     = [NSMutableDictionary dictionaryWithDictionary:
    metadata[exifKey] ?: @{}];
  exif[(__bridge NSString *)kCGImagePropertyExifColorSpace] = sRGB ? @1 : @65535;
  metadata[exifKey] = exif;
  [metadata removeObjectForKey:(__bridge NSString *)kCGImagePropertyProfileName];
  return metadata;
}

// What decides how an app shows an image file's colours, for the log: its type,
// colour profile, bit depth and Exif colour space, whether it carries an HDR
// gain map, and the size and colour space of the thumbnail embedded in it, if
// any, which a preview may show in place of the photo.
RCT_EXPORT_METHOD( imageColorInfo
                  : ( NSString * )inputPath resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( dispatch_get_global_queue( QOS_CLASS_UTILITY, 0 ), ^{
    NSString *input = [inputPath stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    CGImageSourceRef src = CGImageSourceCreateWithURL(
      (__bridge CFURLRef)[NSURL fileURLWithPath:input], nil );
    if ( !src ) { reject( @"IMAGE_INFO_FAILED", @"No image source for file", nil ); return; }
    size_t        index = primaryImageIndex( src );
    NSDictionary *props = (__bridge_transfer NSDictionary *)
      CGImageSourceCopyPropertiesAtIndex( src, index, NULL );
    NSMutableDictionary *info = [NSMutableDictionary dictionary];
    info[@"type"]           = [(__bridge NSString *)CGImageSourceGetType( src ) copy];
    info[@"profile"]        = props[(__bridge NSString *)kCGImagePropertyProfileName];
    info[@"depth"]          = props[(__bridge NSString *)kCGImagePropertyDepth];
    info[@"width"]          = props[(__bridge NSString *)kCGImagePropertyPixelWidth];
    info[@"height"]         = props[(__bridge NSString *)kCGImagePropertyPixelHeight];
    info[@"exifColorSpace"] = props[(__bridge NSString *)kCGImagePropertyExifDictionary]
      [(__bridge NSString *)kCGImagePropertyExifColorSpace];

    NSDictionary *gainMap = (__bridge_transfer NSDictionary *)
      CGImageSourceCopyAuxiliaryDataInfoAtIndex(
        src, index, kCGImageAuxiliaryDataTypeHDRGainMap );
    info[@"gainMap"] = @( gainMap != nil );

    // With neither "create" option, only a thumbnail already in the file
    CGImageRef thumbnail = CGImageSourceCreateThumbnailAtIndex( src, index, NULL );
    if ( thumbnail ) {
      info[@"thumbnail"] = [NSString stringWithFormat:@"%zux%zu",
        CGImageGetWidth( thumbnail ), CGImageGetHeight( thumbnail )];
      CGColorSpaceRef space = CGImageGetColorSpace( thumbnail );
      info[@"thumbnailSpace"] = space
        ? (__bridge_transfer NSString *)CGColorSpaceCopyName( space )
        : nil;
      CGImageRelease( thumbnail );
    }
    CFRelease( src );
    resolve( info );
  } );
}

// The files Photos keeps for an asset, each as its PHAssetResourceType and
// uniform type, e.g. "1:com.canon.cr3-raw-image 5:public.jpeg" for an edited
// raw. 1 is the photo, 4 an alternate (the raw of a raw + JPEG pair), 5 the
// edited version.
RCT_EXPORT_METHOD( photoAssetFormats
                  : ( NSString * )phUri resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( dispatch_get_global_queue( QOS_CLASS_UTILITY, 0 ), ^{
    NSString *localIdentifier = [phUri hasPrefix:@"ph://"] ? [phUri substringFromIndex:5] : phUri;
    PHAsset  *asset = [PHAsset fetchAssetsWithLocalIdentifiers:@[localIdentifier]
                                                       options:nil].firstObject;
    if ( !asset ) { resolve( @"not found" ); return; }
    NSMutableArray<NSString *> *formats = [NSMutableArray array];
    for ( PHAssetResource *resource in [PHAssetResource assetResourcesForAsset:asset] ) {
      [formats addObject:[NSString stringWithFormat:@"%ld:%@",
        (long)resource.type, resource.uniformTypeIdentifier]];
    }
    resolve( [formats componentsJoinedByString:@" "] );
  } );
}

// Writes a full-size sRGB JPEG of a photo about to be shared, when its colours
// would look wrong to an app that ignores its colour profile: HDR (Canon's
// .HIF), more than 8 bits, or a JPEG that isn't sRGB. An 8-bit Display P3 HEIC
// (every iPhone photo) is left alone, as is a GIF, which would lose its
// animation. Resolves { converted }.
RCT_EXPORT_METHOD( convertToSRGBForSharing
                  : ( NSString * )inputPath outputPath
                  : ( NSString * )outputPath resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( cropWriteQueue( ), ^{
    NSString *input  = [inputPath  stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    NSString *output = [outputPath stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    NSURL    *url    = [NSURL fileURLWithPath:input];

    CGImageSourceRef src = CGImageSourceCreateWithURL( (__bridge CFURLRef)url, nil );
    if ( !src ) { reject( @"SHARE_CONVERT_FAILED", @"No image source for file", nil ); return; }
    size_t        index = primaryImageIndex( src );
    NSString     *type  = [(__bridge NSString *)CGImageSourceGetType( src ) copy];
    NSDictionary *props = (__bridge_transfer NSDictionary *)
      CGImageSourceCopyPropertiesAtIndex( src, index, NULL );
    CFRelease( src );

    NSString *profile = props[(__bridge NSString *)kCGImagePropertyProfileName];
    int       depth   = [props[(__bridge NSString *)kCGImagePropertyDepth] intValue];
    CGFloat   longest = MAX(
      [props[(__bridge NSString *)kCGImagePropertyPixelWidth] doubleValue],
      [props[(__bridge NSString *)kCGImagePropertyPixelHeight] doubleValue] );

    BOOL jpeg     = [type isEqualToString:@"public.jpeg"];
    BOOL standard = !profile || [profile hasPrefix:@"sRGB"]
      || ( !jpeg && [profile isEqualToString:@"Display P3"] );
    BOOL convert  = ![type isEqualToString:@"com.compuserve.gif"] && longest > 0
      && ( depth > 8 || !standard );

    if ( !convert ) { resolve( @{ @"converted": @NO } ); return; }

    __block NSData *data = nil;
    withRawDecodeRetries( input, ^BOOL {
      @autoreleasepool {
        CGImageSourceRef source = CGImageSourceCreateWithURL( (__bridge CFURLRef)url, nil );
        if ( !source ) return NO;
        NSMutableDictionary *options = [@{
          (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
          (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform:   @YES,
          (__bridge NSString *)kCGImageSourceShouldCacheImmediately:          @YES,
          (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize:           @( longest ),
        } mutableCopy];
        // Tone-mapped from HDR by the decoder, as an upload is
        if ( @available( iOS 17.0, * ) ) {
          if ( depth > 8 ) {
            options[(__bridge NSString *)kCGImageSourceDecodeRequest] =
              (__bridge NSString *)kCGImageSourceDecodeToSDR;
          }
        }
        CGImageRef decoded = CGImageSourceCreateThumbnailAtIndex(
          source, index, (__bridge CFDictionaryRef)options );
        CFRelease( source );
        if ( !decoded ) return NO;

        // Drawing into an sRGB bitmap is what converts the colours
        size_t          width  = CGImageGetWidth( decoded );
        size_t          height = CGImageGetHeight( decoded );
        CGColorSpaceRef space  = CGColorSpaceCreateWithName( kCGColorSpaceSRGB );
        CGContextRef    ctx    = CGBitmapContextCreate( NULL, width, height, 8, 0, space,
          (CGBitmapInfo)kCGImageAlphaNoneSkipLast | kCGBitmapByteOrderDefault );
        CGColorSpaceRelease( space );
        if ( !ctx ) { CGImageRelease( decoded ); return NO; }
        CGContextDrawImage( ctx, CGRectMake( 0, 0, width, height ), decoded );
        CGImageRelease( decoded );
        CGImageRef drawn = CGBitmapContextCreateImage( ctx );
        CGContextRelease( ctx );
        if ( !drawn ) return NO;
        data = jpegDataFromCroppedImage( drawn, metadataForColorSpace( props, YES ),
                                         (NSInteger)width, (NSInteger)height );
        CGImageRelease( drawn );
        return data != nil;
      }
    } );
    if ( ![data writeToFile:output atomically:YES] ) {
      reject( @"SHARE_CONVERT_FAILED", [NSString stringWithFormat:
        @"Could not convert the photo (type=%@, profile=%@, depth=%d)", type, profile, depth], nil );
      return;
    }
    INatNoteFileWrite( @"share", data.length );
    resolve( @{ @"converted": @YES } );
  } );
}

// Decodes a camera raw through Core Image's RAW pipeline and writes it as a
// JPEG, scaled to fit maxPixel, in sRGB or else Display P3.
//
// This is a different decoder from the one everything else here uses. ImageIO
// cannot demosaic a CR3: CGImageSourceCreateImageAtIndex returns NULL and the
// thumbnail path hands back the full-size JPEG preview the camera embedded —
// the camera's own rendering, with the camera's own corrections already in it.
// Core Image's RAW pipeline demosaics the sensor data instead, which is the
// only way the app ever sees what the sensor actually recorded.
//
// Resolves { decoded: NO, reason } rather than rejecting when this build of
// iOS has no decoder for the file, so the caller can fall back to the old path
// instead of failing an import.
RCT_EXPORT_METHOD( decodeRawToJpeg
                  : ( NSString * )inputPath maxPixel
                  : ( nonnull NSNumber * )maxPixel outputPath
                  : ( NSString * )outputPath sRGB
                  : ( BOOL )sRGB resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  NSString       *input   = [inputPath  stringByReplacingOccurrencesOfString:@"file://" withString:@""];
  NSString       *output  = [outputPath stringByReplacingOccurrencesOfString:@"file://" withString:@""];
  NSTimeInterval  started = [NSDate timeIntervalSinceReferenceDate];
  NSURL          *url     = [NSURL fileURLWithPath:input];

#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
  // The dictionary form rather than the iOS 15 CIRAWFilter class, so this
  // builds against the SDKs the project already targets. Vendor lens
  // correction is left at its default: where Apple has Canon's data for the
  // lens it applies it, and the chromatic aberration measurement downstream
  // reports what is left either way.
  CIFilter *rawFilter = [CIFilter filterWithImageURL:url options:@{}];
#pragma clang diagnostic pop

  if ( !rawFilter ) {
    resolve( @{ @"decoded": @NO, @"reason": @"no raw decoder for this file" } );
    return;
  }
  CIImage *decoded = rawFilter.outputImage;
  if ( !decoded || CGRectIsEmpty( decoded.extent ) || CGRectIsInfinite( decoded.extent ) ) {
    resolve( @{ @"decoded": @NO, @"reason": @"raw decoder produced no image" } );
    return;
  }

  // Scaled before rendering, so the render never materializes the whole
  // 32-megapixel frame. Lanczos rather than an affine transform, whose
  // bilinear sampling softened and aliased fine detail at this 3-4x reduction.
  CGRect  extent = decoded.extent;
  CGFloat longest = MAX( extent.size.width, extent.size.height );
  CGFloat scale = ( longest > [maxPixel floatValue] && longest > 0 )
    ? [maxPixel floatValue] / longest
    : 1.0;
  if ( scale < 1.0 ) {
    // Clamped first, so the filter's taps past the frame read edge pixels
    // rather than transparency, which would darken a thin border.
    CGRect scaledExtent = CGRectMake(
      round( extent.origin.x * scale ), round( extent.origin.y * scale ),
      round( extent.size.width * scale ), round( extent.size.height * scale ) );
    decoded = [[[decoded imageByClampingToExtent]
      imageByApplyingFilter:@"CILanczosScaleTransform"
        withInputParameters:@{
          kCIInputScaleKey:       @( scale ),
          kCIInputAspectRatioKey: @( 1.0 ),
        }]
      imageByCroppingToRect:scaledExtent];
    extent = scaledExtent;
  }

  // An upload is rendered into Display P3: a raw holds far more gamut than
  // sRGB, and iNaturalist keeps the embedded profile. A shared photo is sRGB
  // (see convertToSRGBForSharing).
  CIContext       *context = [CIContext contextWithOptions:nil];
  CGColorSpaceRef  space   = CGColorSpaceCreateWithName(
    sRGB ? kCGColorSpaceSRGB : kCGColorSpaceDisplayP3 );
  CGImageRef       cg      = [context createCGImage:decoded
                                          fromRect:extent
                                            format:kCIFormatRGBA8
                                        colorSpace:space];
  CGColorSpaceRelease( space );
  if ( !cg ) {
    resolve( @{ @"decoded": @NO, @"reason": @"raw render produced no image" } );
    return;
  }

  // The photo keeps the metadata the raw carried: the pixels come from the
  // sensor, everything else from the file.
  CGImageSourceRef src     = CGImageSourceCreateWithURL( (__bridge CFURLRef)url, nil );
  NSDictionary    *srcMeta = nil;
  if ( src ) {
    srcMeta = (__bridge_transfer NSDictionary *)CGImageSourceCopyPropertiesAtIndex( src, 0, nil );
    CFRelease( src );
  }
  // Except the colour space, which describes the camera's own rendering
  srcMeta = metadataForColorSpace( srcMeta, sRGB );
  NSInteger width  = (NSInteger)round( extent.size.width );
  NSInteger height = (NSInteger)round( extent.size.height );
  NSData   *data   = jpegDataFromCroppedImage( cg, srcMeta, width, height );
  CGImageRelease( cg );
  if ( !data ) {
    resolve( @{ @"decoded": @NO, @"reason": @"could not encode the decoded raw" } );
    return;
  }

  [[NSFileManager defaultManager]
    createDirectoryAtPath:[output stringByDeletingLastPathComponent]
    withIntermediateDirectories:YES attributes:nil error:nil];
  if ( ![data writeToFile:output atomically:YES] ) {
    reject( @"RAW_DECODE_FAILED", @"Could not write the decoded raw", nil );
    return;
  }
  INatNoteFileWrite( @"rawDecode", data.length );

  resolve( @{
    @"decoded":    @YES,
    @"outputPath": output,
    @"width":      @( width ),
    @"height":     @( height ),
    @"ms":         @( (int)round( ( [NSDate timeIntervalSinceReferenceDate] - started ) * 1000 ) ),
  } );
}

// Writes the upload copy of a photo: at most maxPixel on its longest side,
// orientation applied, metadata kept, colour space kept. A JPEG that is
// already upright and small enough -- every crop the cropper writes -- is used
// as it is, with no decode or encode at all: its bytes are copied to
// outputPath. Anything else
// is downsampled by ImageIO and encoded once at full quality. Resolves
// { path, reencoded, width, height }.
//
// This replaces the image resizer library for iOS uploads, which always
// redrew and re-encoded (so a crop was compressed twice), drew into an 8-bit
// sRGB context that clipped wide-gamut colour, and resampled by a plain draw.
RCT_EXPORT_METHOD( resizeForUpload
                  : ( NSString * )inputPath maxPixel
                  : ( nonnull NSNumber * )maxPixel outputPath
                  : ( NSString * )outputPath resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( cropWriteQueue( ), ^{
    NSString *input  = [inputPath  stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    NSString *output = [outputPath stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    NSURL    *url    = [NSURL fileURLWithPath:input];
    CGFloat   limit  = [maxPixel doubleValue];

    CGImageSourceRef src = CGImageSourceCreateWithURL( (__bridge CFURLRef)url, nil );
    if ( !src ) { reject( @"RESIZE_FAILED", @"No image source for file", nil ); return; }
    size_t        index = primaryImageIndex( src );
    NSString     *type  = [(__bridge NSString *)CGImageSourceGetType( src ) copy];
    NSDictionary *props = (__bridge_transfer NSDictionary *)
      CGImageSourceCopyPropertiesAtIndex( src, index, NULL );
    CFRelease( src );
    CGFloat   width       = [props[(__bridge NSString *)kCGImagePropertyPixelWidth] doubleValue];
    CGFloat   height      = [props[(__bridge NSString *)kCGImagePropertyPixelHeight] doubleValue];
    NSInteger orientation = [props[(__bridge NSString *)kCGImagePropertyOrientation] integerValue];
    CGFloat   longest     = MAX( width, height );

    NSFileManager *files = [NSFileManager defaultManager];
    [files createDirectoryAtPath:[output stringByDeletingLastPathComponent]
     withIntermediateDirectories:YES attributes:nil error:nil];

    // Already what an upload needs: copying the bytes loses nothing, where a
    // re-encode at even full quality loses a little more every time.
    if ( [type isEqualToString:@"public.jpeg"] && orientation <= 1
      && longest > 0 && longest <= limit ) {
      // Always a copy, never the input itself: the upload copy belongs to its
      // Photo alone, and deleting it must not take anything else's file.
      [files removeItemAtPath:output error:nil];
      NSError *copyError = nil;
      if ( ![files copyItemAtPath:input toPath:output error:&copyError] ) {
        reject( @"RESIZE_FAILED", [NSString stringWithFormat:
          @"Could not copy the photo (freeDiskMB=%llu): %@", freeDiskMB( ),
          copyError.localizedDescription], nil );
        return;
      }
      resolve( @{
        @"path": output, @"reencoded": @NO, @"width": @( width ), @"height": @( height ),
      } );
      return;
    }

    __block NSData   *data      = nil;
    __block NSInteger outWidth  = 0;
    __block NSInteger outHeight = 0;
    int attempts = withRawDecodeRetries( input, ^BOOL {
      @autoreleasepool {
        CGImageSourceRef source = CGImageSourceCreateWithURL( (__bridge CFURLRef)url, nil );
        if ( !source ) return NO;
        // ImageIO's own downsample: it scales in the decoder with a proper
        // filter and hands back the photo in its own colour space.
        NSMutableDictionary *options = [@{
          (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
          (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform:   @YES,
          (__bridge NSString *)kCGImageSourceShouldCacheImmediately:          @YES,
          (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize:
            @( longest > 0 ? MIN( limit, longest ) : limit ),
        } mutableCopy];
        // A 10-bit HDR photo is tone-mapped to SDR by the decoder, as the
        // cropper's display copy is: an 8-bit JPEG can't carry PQ.
        if ( @available( iOS 17.0, * ) ) {
          if ( [props[(__bridge NSString *)kCGImagePropertyDepth] intValue] > 8 ) {
            options[(__bridge NSString *)kCGImageSourceDecodeRequest] =
              (__bridge NSString *)kCGImageSourceDecodeToSDR;
          }
        }
        CGImageRef thumb = CGImageSourceCreateThumbnailAtIndex(
          source, index, (__bridge CFDictionaryRef)options );
        CFRelease( source );
        if ( !thumb ) return NO;

        // Something an 8-bit JPEG can't hold as is (HDR, extended range,
        // deeper than 8 bits) is drawn into an 8-bit wide-gamut bitmap first.
        CGColorSpaceRef thumbSpace = CGImageGetColorSpace( thumb );
        BOOL needsDraw = CGImageGetBitsPerComponent( thumb ) > 8
          || !thumbSpace
          || CGColorSpaceUsesITUR_2100TF( thumbSpace )
          || CGColorSpaceUsesExtendedRange( thumbSpace );
        CGImageRef encodable = thumb;
        if ( needsDraw ) {
          UIImage *drawn = rasterizedImage( [UIImage imageWithCGImage:thumb] );
          CGImageRelease( thumb );
          if ( !drawn.CGImage ) return NO;
          encodable = CGImageRetain( drawn.CGImage );
        }
        outWidth  = (NSInteger)CGImageGetWidth( encodable );
        outHeight = (NSInteger)CGImageGetHeight( encodable );
        data = jpegDataFromCroppedImage( encodable, props, outWidth, outHeight );
        CGImageRelease( encodable );
        return data != nil;
      }
    } );
    if ( !data ) {
      reject( @"RESIZE_FAILED", [NSString stringWithFormat:
        @"Could not resize the photo (type=%@, %.0fx%.0f, attempts=%d)",
        type ?: @"unknown", width, height, attempts], nil );
      return;
    }
    NSError *writeError = nil;
    if ( ![data writeToFile:output options:NSDataWritingAtomic error:&writeError] ) {
      reject( @"RESIZE_FAILED", [NSString stringWithFormat:
        @"Could not write the resized photo (freeDiskMB=%llu): %@", freeDiskMB( ),
        writeError.localizedDescription], nil );
      return;
    }
    INatNoteFileWrite( @"uploadResize", data.length );
    resolve( @{
      @"path": output, @"reencoded": @YES, @"width": @( outWidth ), @"height": @( outHeight ),
    } );
  } );
}

// Sets Exif SubjectDistance (metres) on a file without touching its pixels:
// ImageIO copies the compressed image data across and only rewrites the
// metadata. Writing it through react-native-exify instead decoded the photo
// and encoded it again, one more lossy generation on every Canon upload copy.
RCT_EXPORT_METHOD( writeSubjectDistance
                  : ( NSString * )inputPath distance
                  : ( nonnull NSNumber * )distance resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( cropWriteQueue( ), ^{
    NSString *path = [inputPath stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    NSURL    *url  = [NSURL fileURLWithPath:path];
    CGImageSourceRef src = CGImageSourceCreateWithURL( (__bridge CFURLRef)url, nil );
    if ( !src ) { reject( @"EXIF_WRITE_FAILED", @"No image source for file", nil ); return; }
    CFStringRef type = CGImageSourceGetType( src );

    CGMutableImageMetadataRef metadata = CGImageMetadataCreateMutable( );
    CGImageMetadataSetValueMatchingImageProperty(
      metadata, kCGImagePropertyExifDictionary, kCGImagePropertyExifSubjectDistance,
      (__bridge CFNumberRef)distance );

    NSString *tmp = [path stringByAppendingFormat:@".%@.tmp", [NSUUID UUID].UUIDString];
    CGImageDestinationRef dest = type
      ? CGImageDestinationCreateWithURL(
          (__bridge CFURLRef)[NSURL fileURLWithPath:tmp], type, 1, nil )
      : NULL;
    BOOL copied = NO;
    if ( dest ) {
      NSDictionary *options = @{
        (__bridge NSString *)kCGImageDestinationMetadata:      (__bridge id)metadata,
        (__bridge NSString *)kCGImageDestinationMergeMetadata: @YES,
      };
      copied = CGImageDestinationCopyImageSource(
        dest, src, (__bridge CFDictionaryRef)options, NULL );
      CFRelease( dest );
    }
    CFRelease( metadata );
    CFRelease( src );

    NSFileManager *files = [NSFileManager defaultManager];
    NSError       *moveError = nil;
    if ( !copied
      || ![files replaceItemAtURL:url
                    withItemAtURL:[NSURL fileURLWithPath:tmp]
                   backupItemName:nil
                          options:0
                 resultingItemURL:nil
                            error:&moveError] ) {
      [files removeItemAtPath:tmp error:nil];
      reject( @"EXIF_WRITE_FAILED", copied
        ? moveError.localizedDescription
        : @"Could not copy the image with new metadata", nil );
      return;
    }
    resolve( @YES );
  } );
}

// ─── Video helpers ───────────────────────────────────────────────────────────

RCT_EXPORT_METHOD( extractAudioFromVideo
                  : ( NSString * )videoUri destPath
                  : ( NSString * )destPath resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  NSString *outputPath = [destPath stringByReplacingOccurrencesOfString:@"file://" withString:@""];
  [[NSFileManager defaultManager]
    createDirectoryAtPath:[outputPath stringByDeletingLastPathComponent]
    withIntermediateDirectories:YES attributes:nil error:nil];

  InatResolveVideoAsset( videoUri, ^( AVAsset *asset, NSError *error ) {
    if ( !asset ) {
      reject( @"AUDIO_EXTRACT_FAILED", error.localizedDescription, error );
      return;
    }
    AVAssetExportSession *exporter = [[AVAssetExportSession alloc]
      initWithAsset:asset presetName:AVAssetExportPresetAppleM4A];
    if ( !exporter ) {
      reject( @"AUDIO_EXTRACT_FAILED", @"Could not create export session", nil );
      return;
    }
    exporter.outputURL = [NSURL fileURLWithPath:outputPath];
    exporter.outputFileType = AVFileTypeAppleM4A;
    [exporter exportAsynchronouslyWithCompletionHandler:^{
      if ( exporter.status == AVAssetExportSessionStatusCompleted ) {
        resolve( [NSString stringWithFormat:@"file://%@", outputPath] );
      } else {
        reject( @"AUDIO_EXTRACT_FAILED",
                exporter.error.localizedDescription ?: @"Export failed",
                exporter.error );
      }
    }];
  } );
}

// Resolves with the length of a video in seconds.
RCT_EXPORT_METHOD( videoDuration
                  : ( NSString * )videoUri resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  InatResolveVideoAsset( videoUri, ^( AVAsset *asset, NSError *error ) {
    Float64 seconds = asset ? CMTimeGetSeconds( asset.duration ) : 0;
    if ( isfinite( seconds ) && seconds > 0 ) {
      resolve( @( seconds ) );
    } else {
      reject( @"VIDEO_DURATION_FAILED",
              error.localizedDescription ?: @"Could not read the video's length", error );
    }
  } );
}

// Options, all numbers and all optional: start and duration (seconds of the
// video to use), fps, and maxDimension (longest side of the GIF in pixels).
// See GifClip.h for the defaults and limits.
RCT_EXPORT_METHOD( convertVideoToGif
                  : ( NSString * )videoUri destPath
                  : ( NSString * )destPath options
                  : ( NSDictionary * )options resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  NSString *outputPath = [destPath stringByReplacingOccurrencesOfString:@"file://" withString:@""];
  [[NSFileManager defaultManager]
    createDirectoryAtPath:[outputPath stringByDeletingLastPathComponent]
    withIntermediateDirectories:YES attributes:nil error:nil];

  InatResolveVideoAsset( videoUri, ^( AVAsset *asset, NSError *resolveError ) {
    if ( !asset ) {
      reject( @"GIF_FAILED", resolveError.localizedDescription, resolveError );
      return;
    }

    AVAssetTrack *track = [asset tracksWithMediaType:AVMediaTypeVideo].firstObject;
    InatGifClip clip = InatGifClipMake(
      CMTimeGetSeconds( asset.duration ),
      [options[@"start"] doubleValue],
      [options[@"duration"] doubleValue],
      [options[@"fps"] doubleValue] );

    AVAssetImageGenerator *gen = [[AVAssetImageGenerator alloc] initWithAsset:asset];
    gen.appliesPreferredTrackTransform = YES;
    // The GIF plays in the app, and every frame of an animated image is
    // decoded and held at once: at the source video's own resolution, 20
    // frames of 1080p is ~166MB of live pixels per cell that draws it, in a
    // grid that draws several. Bounded here rather than at display time
    // because nothing downstream can decode an animation partially.
    double maxSide = InatGifClipMaxSide(
      clip,
      track ? track.naturalSize.width : 0,
      track ? track.naturalSize.height : 0,
      [options[@"maxDimension"] doubleValue] );
    gen.maximumSize = CGSizeMake( maxSide, maxSide );
    // Within half a frame, or neighbouring frames of a fast GIF would come out
    // as the same frame of the video
    CMTime tolerance = CMTimeMakeWithSeconds( 0.5 / clip.fps, 600 );
    gen.requestedTimeToleranceBefore = tolerance;
    gen.requestedTimeToleranceAfter = tolerance;

    NSURL *outputURL = [NSURL fileURLWithPath:outputPath];
    CGImageDestinationRef gifDest = CGImageDestinationCreateWithURL(
      (__bridge CFURLRef)outputURL, CFSTR( "com.compuserve.gif" ), clip.frames, nil );
    if ( !gifDest ) {
      reject( @"GIF_FAILED", @"Could not create GIF destination", nil );
      return;
    }

    NSDictionary *fileProps = @{
      (__bridge NSString *)kCGImagePropertyGIFDictionary: @{
        (__bridge NSString *)kCGImagePropertyGIFLoopCount: @0,
      },
    };
    CGImageDestinationSetProperties( gifDest, (__bridge CFDictionaryRef)fileProps );

    NSDictionary *frameProps = @{
      (__bridge NSString *)kCGImagePropertyGIFDictionary: @{
        (__bridge NSString *)kCGImagePropertyGIFDelayTime: @( 1.0 / clip.fps ),
      },
    };

    // Finalizing fails unless as many frames are added as were promised, so one
    // that can't be read (the video track can end before the asset does) is
    // filled in with the frame before it.
    CGImageRef lastFrame = NULL;
    int framesAdded = 0;
    for ( int i = 0; i < clip.frames; i++ ) {
      CMTime requested = CMTimeMakeWithSeconds( InatGifClipFrameTime( clip, i ), 600 );
      CGImageRef frame = [gen copyCGImageAtTime:requested actualTime:NULL error:nil];
      if ( frame ) {
        CGImageRelease( lastFrame );
        lastFrame = frame;
      }
      if ( lastFrame ) {
        CGImageDestinationAddImage( gifDest, lastFrame, (__bridge CFDictionaryRef)frameProps );
        framesAdded++;
      }
    }

    if ( !lastFrame ) {
      CFRelease( gifDest );
      reject( @"GIF_FAILED", @"No frames could be extracted", nil );
      return;
    }
    for ( ; framesAdded < clip.frames; framesAdded++ ) {
      CGImageDestinationAddImage( gifDest, lastFrame, (__bridge CFDictionaryRef)frameProps );
    }
    CGImageRelease( lastFrame );

    BOOL ok = CGImageDestinationFinalize( gifDest );
    CFRelease( gifDest );
    if ( ok ) {
      resolve( [NSString stringWithFormat:@"file://%@", outputPath] );
    } else {
      reject( @"GIF_FAILED", @"Could not write GIF file", nil );
    }
  } );
}

// ─── Key window ─────────────────────────────────────────────────────────────

// The key/foreground window — the same window iOS uses to present its Photos
// confirmation.
- ( UIWindow * )inatKeyWindow
{
  // Prefer the window on a genuinely foreground-active scene rather than the
  // deprecated UIApplication.windows list, which isn't guaranteed to reflect
  // the active scene on multi-scene-capable builds. (sceneState=0 in the
  // logged diagnostics is UISceneActivationStateForegroundActive — i.e.
  // healthy — not "unattached"; that enum's unattached case is -1. So this
  // was not, on its own, the cause of the hang below.)
  if ( @available( iOS 13.0, * ) ) {
    for ( UIScene *scene in UIApplication.sharedApplication.connectedScenes ) {
      if ( ![scene isKindOfClass:[UIWindowScene class]] ) continue;
      if ( scene.activationState != UISceneActivationStateForegroundActive ) continue;
      UIWindowScene *windowScene = ( UIWindowScene * )scene;
      if ( @available( iOS 15.0, * ) ) {
        if ( windowScene.keyWindow ) { return windowScene.keyWindow; }
      }
      for ( UIWindow *w in windowScene.windows ) {
        if ( w.isKeyWindow ) { return w; }
      }
      for ( UIWindow *w in windowScene.windows ) {
        if ( !w.isHidden ) { return w; }
      }
    }
  }

  UIWindow *keyWindow = nil;
  for ( UIWindow *w in UIApplication.sharedApplication.windows ) {
    if ( w.isKeyWindow ) { keyWindow = w; break; }
  }
  if ( !keyWindow ) {
    for ( UIWindow *w in UIApplication.sharedApplication.windows ) {
      if ( !w.isHidden ) { keyWindow = w; break; }
    }
  }
  return keyWindow;
}

// ─── Library original lookup ────────────────────────────────────────────────
//
// Finds the photo-library asset a photo was imported from when the app never
// recorded its ph:// uri: the one asset taken at the given time (to the
// second) at the given location (to the metre), else the only asset taken in
// that second when the observation has no location or it's within 100 m (an
// edited or rounded observation location), else the one at that location
// taken a time-zone shift away (see below). Resolves its uri only when one
// asset qualifies, with how many matched each, for the log.
RCT_EXPORT_METHOD( findLibraryOriginal
                  : ( NSDictionary * )options resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( dispatch_get_global_queue( QOS_CLASS_UTILITY, 0 ), ^{
    PHAuthorizationStatus status =
      [PHPhotoLibrary authorizationStatusForAccessLevel:PHAccessLevelReadWrite];
    NSNumber *timeMs = options[@"time"];
    NSNumber *lat = options[@"latitude"];
    NSNumber *lng = options[@"longitude"];
    if ( ( status != PHAuthorizationStatusAuthorized && status != PHAuthorizationStatusLimited )
      || ![timeMs isKindOfClass:[NSNumber class]] ) {
      resolve( nil );
      return;
    }
    // EXIF times are whole seconds; creationDate can carry the subseconds.
    NSDate *time = [NSDate dateWithTimeIntervalSince1970:timeMs.doubleValue / 1000];
    PHFetchOptions *fetch = [PHFetchOptions new];
    fetch.predicate = [NSPredicate predicateWithFormat:
      @"mediaType == %ld AND creationDate >= %@ AND creationDate < %@",
      ( long )PHAssetMediaTypeImage, time, [time dateByAddingTimeInterval:1]];
    // iCloud Photos assets are in the user library whether downloaded or not
    // (reading their EXIF downloads them); shared albums need asking for.
    fetch.includeAssetSourceTypes = PHAssetSourceTypeUserLibrary | PHAssetSourceTypeCloudShared
      | PHAssetSourceTypeiTunesSynced;
    PHFetchResult<PHAsset *> *assets = [PHAsset fetchAssetsWithOptions:fetch];
    CLLocation *place = [lat isKindOfClass:[NSNumber class]] && [lng isKindOfClass:[NSNumber class]]
      ? [[CLLocation alloc] initWithLatitude:lat.doubleValue longitude:lng.doubleValue]
      : nil;
    NSMutableArray<PHAsset *> *matches = [NSMutableArray array];
    [assets enumerateObjectsUsingBlock:^( PHAsset *asset, NSUInteger idx, BOOL *stop ) {
      if ( place && asset.location && [asset.location distanceFromLocation:place] <= 1 ) {
        [matches addObject:asset];
      }
    }];
    PHAsset *pick = matches.count == 1 ? matches.firstObject : nil;
    PHAsset *only = assets.count == 1 ? assets.firstObject : nil;
    if ( !pick && only
      && ( !place || !only.location || [only.location distanceFromLocation:place] <= 100 ) ) {
      pick = only;
    }
    // Several assets taken in the same second at the observation's exact spot
    // are one capture saved more than once (an edited duplicate, a RAW+JPEG
    // pair, a burst), so any of them carries its camera settings. The log
    // showed these, in_second=2 at_location=2, never matching.
    BOOL sameShot = NO;
    if ( !pick && matches.count > 1 && matches.count == assets.count ) {
      pick = matches.firstObject;
      sameShot = YES;
    }
    // How far the only asset in that second is from the observation, for the
    // log when it's too far to be taken.
    NSNumber *onlyDistance = only && place && only.location
      ? @( round( [only.location distanceFromLocation:place] ) )
      : nil;
    // Older photos often miss the exact second: their observation time was
    // worked out in the account's or device's time zone rather than the one
    // the photo was taken in (and photos from before cameras wrote
    // OffsetTimeOriginal got a creationDate in whichever zone they were
    // imported in), so the two differ by whole hours or a 15/30/45-minute zone
    // step. Some observations also kept the time only to the minute. Look for
    // an asset at such an offset, and accept one only when it is the single
    // candidate at the observation's exact location (to the metre), or, for an
    // observation without a location, the single candidate at all.
    NSUInteger shiftedCount = 0;
    if ( !pick ) {
      static const NSTimeInterval maxShift = 14 * 3600;
      static const double zoneStep = 15 * 60;
      NSTimeInterval window = fmod( timeMs.doubleValue / 1000, 60 ) == 0 ? 60 : 1;
      PHFetchOptions *wide = [PHFetchOptions new];
      wide.predicate = [NSPredicate predicateWithFormat:
        @"mediaType == %ld AND creationDate >= %@ AND creationDate < %@",
        ( long )PHAssetMediaTypeImage, [time dateByAddingTimeInterval:-maxShift],
        [time dateByAddingTimeInterval:maxShift + window]];
      wide.includeAssetSourceTypes = fetch.includeAssetSourceTypes;
      NSMutableArray<PHAsset *> *shifted = [NSMutableArray array];
      NSMutableArray<PHAsset *> *shiftedAtLocation = [NSMutableArray array];
      [[PHAsset fetchAssetsWithOptions:wide] enumerateObjectsUsingBlock:
        ^( PHAsset *asset, NSUInteger idx, BOOL *stop ) {
        NSTimeInterval offset = [asset.creationDate timeIntervalSinceDate:time];
        double intoStep = fmod( fmod( offset, zoneStep ) + zoneStep, zoneStep );
        if ( intoStep >= window ) return;
        [shifted addObject:asset];
        if ( place && asset.location && [asset.location distanceFromLocation:place] <= 1 ) {
          [shiftedAtLocation addObject:asset];
        }
      }];
      shiftedCount = shifted.count;
      if ( place ) {
        if ( shiftedAtLocation.count == 1 ) pick = shiftedAtLocation.firstObject;
      } else if ( shifted.count == 1 ) {
        pick = shifted.firstObject;
      }
    }
    NSMutableDictionary *result = [@{
      @"inSecond": @( assets.count ), @"atLocation": @( matches.count ),
      @"shifted": @( shiftedCount ), @"sameShot": @( sameShot ),
    } mutableCopy];
    if ( onlyDistance ) result[@"onlyDistance"] = onlyDistance;
    if ( pick ) {
      result[@"uri"] = [@"ph://" stringByAppendingString:pick.localIdentifier];
    }
    resolve( result );
  } );
}

// The crop's rendering for Photos, without re-encoding: a JPEG original's DCT
// blocks inside the crop are copied over as they are, stored upright. Nil, with
// why in `skipped`, for anything that has to be decoded and re-encoded instead
// (camera raws, HEIC, a file the copy refuses). `savedCrop` becomes the region
// actually kept, which the block grid can move by up to 15 pixels at the top
// and left.
static NSData *losslessCroppedJpegData( NSString *path, NSDictionary **savedCrop,
                                        NSString **skipped )
{
  if ( isCameraRawFile( path ) ) {
    *skipped = @"camera raw";
    return nil;
  }
  NSData *original = [NSData dataWithContentsOfFile:path
                                            options:NSDataReadingMappedIfSafe
                                              error:nil];
  if ( !original ) {
    *skipped = @"unreadable";
    return nil;
  }
  NSDictionary *crop = *savedCrop;
  InatLosslessJpegCropResult result;
  char reason[256] = "";
  if ( !InatLosslessJpegCrop( original.bytes, original.length,
                              [crop[@"x"] doubleValue], [crop[@"y"] doubleValue],
                              [crop[@"w"] doubleValue], [crop[@"h"] doubleValue],
                              &result, reason, sizeof( reason ) ) ) {
    *skipped = [NSString stringWithUTF8String:reason] ?: @"refused";
    return nil;
  }
  double width = result.displayWidth;
  double height = result.displayHeight;
  *savedCrop = @{
    @"x": @( result.cropX / width ),
    @"y": @( result.cropY / height ),
    @"w": @( result.cropWidth / width ),
    @"h": @( result.cropHeight / height ),
  };
  return [NSData dataWithBytesNoCopy:result.data length:result.length freeWhenDone:YES];
}

// The photo at input with a crop and an exposure gain (brightness, 1 =
// unchanged) applied, as a temporary JPEG for Photos to show over the
// original, with the adjustment data recording the edit. crop is normalized
// {x, y, w, h} in display orientation. nil, with failure set, when it can't be
// rendered; losslessSkipped says why a render was re-encoded rather than
// copied losslessly. The caller deletes the file. Runs on photoSaveQueue.
static NSURL *renderedPhotoEdit( NSString *input, NSDictionary *crop, NSNumber *brightness,
                                 PHAdjustmentData **adjustmentData,
                                 NSString **losslessSkipped, NSString **failure )
{
  NSURL *inputURL = [NSURL fileURLWithPath:input];
  float gain = [brightness floatValue];
  if ( !isfinite( gain ) || gain <= 0 ) gain = 1.0f;
  NSDictionary *savedCrop = crop;
  NSString *skipped = nil;
  // A lossless copy keeps the original's pixels as they are, so it can't
  // carry a brightness change: an adjusted crop is always rendered.
  __block NSData *data = nil;
  if ( gain == 1.0f ) {
    data = losslessCroppedJpegData( input, &savedCrop, &skipped );
  } else {
    skipped = @"brightness";
  }
  int attempts = 0;
  if ( !data ) {
    // Decoded whole and re-encoded at full size and quality: the render
    // Photos shows over the kept original.
    savedCrop = crop;
    CGImageSourceRef src = CGImageSourceCreateWithURL( (__bridge CFURLRef)inputURL, nil );
    NSDictionary *srcMeta = nil;
    if ( src ) {
      srcMeta = (__bridge_transfer NSDictionary *)CGImageSourceCopyPropertiesAtIndex( src, 0, nil );
      CFRelease( src );
    }
    // USB imports are often camera raws, whose decode needs the same lock and
    // retries cropImage gives it; a bare decode that came back empty refused
    // the save, which stopped the sweep at this photo on every run.
    attempts = withRawDecodeRetries( input, ^BOOL {
      @autoreleasepool {
        UIImage *image = [UIImage imageWithContentsOfFile:input];
        if ( !image ) return NO;
        CGFloat w = image.size.width * image.scale;
        CGFloat h = image.size.height * image.scale;
        CGRect rect = CGRectIntegral( CGRectMake(
          [crop[@"x"] doubleValue] * w, [crop[@"y"] doubleValue] * h,
          [crop[@"w"] doubleValue] * w, [crop[@"h"] doubleValue] * h ) );
        data = croppedJpegData( image, CGRectIntersection( rect, CGRectMake( 0, 0, w, h ) ),
                                srcMeta, gain, 0 );
        return data != nil;
      }
    } );
  }
  if ( !data ) {
    *failure = [NSString stringWithFormat:
      @"Could not render cropped image (attempts=%d)", attempts];
    return nil;
  }
  NSURL *rendered = [NSURL fileURLWithPath:[NSTemporaryDirectory()
    stringByAppendingPathComponent:[[NSUUID UUID].UUIDString stringByAppendingString:@".jpg"]]];
  if ( ![data writeToURL:rendered atomically:YES] ) {
    *failure = @"Could not write cropped image";
    return nil;
  }
  // The region the render holds, so Photos' editor opens on it, and the
  // exposure gain baked into it
  NSData *adjustment = [NSJSONSerialization dataWithJSONObject:@{
    @"crop": @{
      @"x": savedCrop[@"x"], @"y": savedCrop[@"y"],
      @"w": savedCrop[@"w"], @"h": savedCrop[@"h"],
    },
    @"brightness": @( gain ),
  } options:0 error:nil];
  *adjustmentData = [[PHAdjustmentData alloc]
    initWithFormatIdentifier:[NSBundle mainBundle].bundleIdentifier
               formatVersion:@"1.0"
                        data:adjustment];
  *losslessSkipped = skipped;
  return rendered;
}

// Saves an original image file to Photos with a crop and an exposure gain
// (brightness, 1 = unchanged) applied as a PhotoKit edit: the asset keeps the
// full, unadjusted original, shows the cropped and adjusted render, and the
// Photos app's Revert brings the original back. crop is normalized
// {x, y, w, h} in display orientation. Resolves the new asset's ph:// URI,
// whether the edit was applied, and, when its render was re-encoded rather
// than copied losslessly, why (losslessSkipped).
RCT_EXPORT_METHOD( saveCroppedAsset
                  : ( NSString * )fileUri crop
                  : ( NSDictionary * )crop brightness
                  : ( nonnull NSNumber * )brightness resolver
                  : ( RCTPromiseResolveBlock )resolve rejecter
                  : ( RCTPromiseRejectBlock )reject )
{
  dispatch_async( photoSaveQueue( ), ^{
    NSString *input = [fileUri stringByReplacingOccurrencesOfString:@"file://" withString:@""];
    NSURL *inputURL = [NSURL fileURLWithPath:input];
    PHAdjustmentData *adjustmentData = nil;
    NSString *losslessSkipped = nil;
    NSString *failure = nil;
    NSURL *rendered = renderedPhotoEdit( input, crop, brightness, &adjustmentData,
                                         &losslessSkipped, &failure );
    if ( !rendered ) {
      reject( @"CROP_FAILED", failure, nil );
      return;
    }

    dispatch_async( dispatch_get_main_queue(), ^{
      __block NSString *localId = nil;
      __block NSError *copyError = nil;
      [[PHPhotoLibrary sharedPhotoLibrary] performChanges:^{
        PHAssetCreationRequest *request = [PHAssetCreationRequest creationRequestForAsset];
        [request addResourceWithType:PHAssetResourceTypePhoto fileURL:inputURL options:nil];
        PHContentEditingOutput *output = [[PHContentEditingOutput alloc]
          initWithPlaceholderForCreatedAsset:request.placeholderForCreatedAsset];
        output.adjustmentData = adjustmentData;
        if ( [[NSFileManager defaultManager] copyItemAtURL:rendered
                                                     toURL:output.renderedContentURL
                                                     error:&copyError] ) {
          request.contentEditingOutput = output;
        }
        localId = request.placeholderForCreatedAsset.localIdentifier;
      } completionHandler:^( BOOL success, NSError *error ) {
        [[NSFileManager defaultManager] removeItemAtURL:rendered error:nil];
        if ( success && localId ) {
          resolve( @{
            @"uri": [@"ph://" stringByAppendingString:localId],
            @"cropped": @( copyError == nil ),
            @"losslessSkipped": losslessSkipped ?: [NSNull null],
          } );
        } else {
          reject( @"SAVE_FAILED", error.localizedDescription ?: @"unknown", error );
        }
      }];
    } );
  } );
}

// How long to wait for a modal the user has open to close before dismissing
// it, and for Photos to hand over an asset (an iCloud original is downloaded).
static const NSTimeInterval kInatEditWaitSeconds = 60;

// Runs work on the main queue once nothing is presented, dismissing whatever
// still is at the deadline: iOS silently never shows its confirmation over a
// modal. Waiting first, because this edit runs in the background, and React
// Native doesn't know when a modal it has open is dismissed under it.
- ( void )whenNothingIsPresentedBefore:( NSDate * )deadline run:( void ( ^ )( void ) )work
{
  UIViewController *root = [self inatKeyWindow].rootViewController;
  if ( !root.presentedViewController ) {
    work( );
  } else if ( [deadline timeIntervalSinceNow] <= 0 ) {
    [root dismissViewControllerAnimated:NO completion:^{
      inatAfterDismissalSettles( work );
    }];
  } else {
    dispatch_after(
      dispatch_time( DISPATCH_TIME_NOW, ( int64_t )( 0.5 * NSEC_PER_SEC ) ),
      dispatch_get_main_queue( ),
      ^{ [self whenNothingIsPresentedBefore:deadline run:work]; }
    );
  }
}

// Applies a crop and an exposure gain to an asset already in Photos, as an
// edit that Revert in Photos undoes, replacing any earlier edit. fileUri is
// the uncropped, unadjusted photo to render the edit from; crop and brightness
// are as in saveCroppedAsset. iOS asks the user first for an asset this app
// didn't create: EDIT_DECLINED if they say no.
RCT_EXPORT_METHOD( editAsset
                  : ( NSString * )phUri fileUri
                  : ( NSString * )fileUri crop
                  : ( NSDictionary * )crop brightness
                  : ( nonnull NSNumber * )brightness resolver
                  : ( RCTPromiseResolveBlock )resolvePromise rejecter
                  : ( RCTPromiseRejectBlock )rejectPromise )
{
  // The user may go straight to Photos to see the edit, and iOS would suspend
  // the app partway through it. Ask for the time to finish.
  __block UIBackgroundTaskIdentifier backgroundTask = UIBackgroundTaskInvalid;
  // Main queue only
  void ( ^endBackgroundTask )( void ) = ^{
    if ( backgroundTask == UIBackgroundTaskInvalid ) return;
    [[UIApplication sharedApplication] endBackgroundTask:backgroundTask];
    backgroundTask = UIBackgroundTaskInvalid;
  };
  backgroundTask = [[UIApplication sharedApplication]
    beginBackgroundTaskWithName:@"editAsset" expirationHandler:endBackgroundTask];
  RCTPromiseResolveBlock resolve = ^( id result ) {
    resolvePromise( result );
    dispatch_async( dispatch_get_main_queue( ), endBackgroundTask );
  };
  RCTPromiseRejectBlock reject = ^( NSString *code, NSString *message, NSError *error ) {
    rejectPromise( code, message, error );
    dispatch_async( dispatch_get_main_queue( ), endBackgroundTask );
  };
  dispatch_async( photoSaveQueue( ), ^{
    NSString *localIdentifier = [phUri hasPrefix:@"ph://"]
      ? [phUri substringFromIndex:5]
      : phUri;
    PHAsset *asset =
      [PHAsset fetchAssetsWithLocalIdentifiers:@[localIdentifier] options:nil].firstObject;
    if ( !asset ) {
      reject( @"ASSET_NOT_FOUND", @"PHAsset not found", nil );
      return;
    }
    if ( ![asset canPerformEditOperation:PHAssetEditOperationContent] ) {
      reject( @"EDIT_FAILED", @"Photos does not allow editing this asset", nil );
      return;
    }
    PHAdjustmentData *adjustmentData = nil;
    NSString *losslessSkipped = nil;
    NSString *failure = nil;
    NSURL *rendered = renderedPhotoEdit(
      [fileUri stringByReplacingOccurrencesOfString:@"file://" withString:@""],
      crop, brightness, &adjustmentData, &losslessSkipped, &failure );
    if ( !rendered ) {
      reject( @"CROP_FAILED", failure, nil );
      return;
    }

    dispatch_async( dispatch_get_main_queue( ), ^{
      void ( ^fail )( NSString *, NSString *, NSError * ) =
        ^( NSString *code, NSString *message, NSError *error ) {
          [[NSFileManager defaultManager] removeItemAtURL:rendered error:nil];
          reject( code, message, error );
        };

      void ( ^commit )( PHContentEditingInput * ) = ^( PHContentEditingInput *editingInput ) {
        PHContentEditingOutput *output =
          [[PHContentEditingOutput alloc] initWithContentEditingInput:editingInput];
        output.adjustmentData = adjustmentData;
        NSError *copyError = nil;
        if ( ![[NSFileManager defaultManager] copyItemAtURL:rendered
                                                      toURL:output.renderedContentURL
                                                      error:&copyError] ) {
          fail( @"EDIT_FAILED", copyError.localizedDescription ?: @"Could not write edit", copyError );
          return;
        }
        [[PHPhotoLibrary sharedPhotoLibrary] performChanges:^{
          [PHAssetChangeRequest changeRequestForAsset:asset].contentEditingOutput = output;
        } completionHandler:^( BOOL success, NSError *error ) {
          if ( success ) {
            [[NSFileManager defaultManager] removeItemAtURL:rendered error:nil];
            resolve( nil );
            return;
          }
          BOOL declined = [error.domain isEqualToString:PHPhotosErrorDomain]
            && error.code == PHPhotosErrorUserCancelled;
          fail( declined ? @"EDIT_DECLINED" : @"EDIT_FAILED",
                error.localizedDescription ?: @"unknown", error );
        }];
      };

      PHContentEditingInputRequestOptions *options =
        [[PHContentEditingInputRequestOptions alloc] init];
      options.networkAccessAllowed = YES;
      // Edits replace each other rather than stack: each is rendered from the
      // whole photo, so the original stays the base, whoever edited it last.
      options.canHandleAdjustmentData = ^BOOL( PHAdjustmentData *existing ) { return YES; };
      // Touched only on the main queue. The completion handler isn't promised
      // to come at all from a stalled download.
      __block BOOL answered = NO;
      PHContentEditingInputRequestID request = [asset
        requestContentEditingInputWithOptions:options
        completionHandler:^( PHContentEditingInput *editingInput, NSDictionary *info ) {
          dispatch_async( dispatch_get_main_queue( ), ^{
            if ( answered ) return;
            answered = YES;
            if ( !editingInput ) {
              NSError *error = info[PHContentEditingInputErrorKey];
              fail( @"EDIT_FAILED",
                    error.localizedDescription ?: @"Photos did not provide the asset", error );
              return;
            }
            [self whenNothingIsPresentedBefore:
                    [NSDate dateWithTimeIntervalSinceNow:kInatEditWaitSeconds]
                                           run:^{ commit( editingInput ); }];
          } );
        }];
      dispatch_after(
        dispatch_time( DISPATCH_TIME_NOW,
                       ( int64_t )( kInatEditWaitSeconds * NSEC_PER_SEC ) ),
        dispatch_get_main_queue( ),
        ^{
          if ( answered ) return;
          answered = YES;
          [asset cancelContentEditingInputRequest:request];
          fail( @"EDIT_FAILED", @"Timed out getting the asset from Photos", nil );
        }
      );
    } );
  } );
}

@end


// The part of a photo a slider frame needs (draft), scaled to the size it's drawn
// at, or nil. Made once per drag, so each frame of it is only a colour lookup
// over about a screenful of pixels instead of the whole photo.
static CIImage *exposureDraftImage( CIImage *photo, ExposureDraft draft, CGColorSpaceRef cs )
{
  IOSurfaceRef surface = exposureCreateSurface( draft.drawWidth, draft.drawHeight, cs );
  if ( !surface ) return nil;
  // Core Image measures from the bottom left
  CGFloat bottom = photo.extent.size.height - draft.y - draft.height;
  CIImage *part = [[photo imageByClampingToExtent]
    imageByApplyingTransform:CGAffineTransformMakeTranslation( -draft.x, -bottom )];
  if ( draft.drawWidth != draft.width || draft.drawHeight != draft.height ) {
    CGFloat scaleX = (CGFloat)draft.drawWidth / draft.width;
    CGFloat scaleY = (CGFloat)draft.drawHeight / draft.height;
    CIFilter *lanczos = [CIFilter filterWithName:@"CILanczosScaleTransform"];
    [lanczos setValue:part forKey:kCIInputImageKey];
    [lanczos setValue:@( scaleY ) forKey:kCIInputScaleKey];
    [lanczos setValue:@( scaleX / scaleY ) forKey:kCIInputAspectRatioKey];
    part = lanczos.outputImage;
  }
  CGRect bounds = CGRectMake( 0, 0, draft.drawWidth, draft.drawHeight );
  part = [part imageByCroppingToRect:bounds];
  CIImage *result = nil;
  if ( part ) {
    [exposureContext( ) render:part toIOSurface:surface bounds:bounds colorSpace:cs];
    // Keeps the surface for as long as it's in use
    result = [CIImage imageWithIOSurface:surface
                                 options:@{ kCIImageColorSpace: (__bridge id)cs }];
  }
  CFRelease( surface );
  return result;
}

// ─── Exposure preview view ───────────────────────────────────────────────────

// The photo at `uri` drawn with exposure gain `gain` through the same GPU
// filter the crop writer bakes into the saved file (exposureFilteredImage),
// laid over the plain photo while the gain isn't 1. It draws nothing at a gain
// of 1, so the photo beneath (and its sharper zoom copies) shows through.
// `maxPixelSize` caps the decode's long side; `preload` decodes the photo
// before the gain first moves, for a slider that is about to be dragged.
// `cropRect` ([x, y, w, h], as fractions of the photo) keeps and draws only that
// part, where the whole photo would show it, for a tile framed on a small
// subject: a 4096 pixel photo is 43 MB, and its drawing as much again.
//
// While the gain is moving only the part of the photo that's on screen is
// drawn, at screen resolution, on a layer of its own over that part. Once the
// gain has rested for kExposureSettleSeconds the whole photo is drawn at full
// resolution and takes over, ready to be panned and zoomed.
//
// A GIF plays: while the gain isn't 1, each of its frames in turn becomes the
// photo that's drawn.
static const CGFloat kExposurePreviewDefaultMaxPixel = 2048;
static const CGFloat kExposurePreviewLargestMaxPixel = 4096;
static const NSTimeInterval kExposureSettleSeconds = 0.15;

@interface ExposureImageView : UIView
@property ( nonatomic, copy ) NSString *uri;
@property ( nonatomic ) double gain;
@property ( nonatomic ) double maxPixelSize;
@property ( nonatomic, copy ) NSArray<NSNumber *> *cropRect;
@property ( nonatomic ) BOOL preload;
@end

// Which pixels of a decoded photo an image holds
typedef struct {
  int photoWidth, photoHeight;
  ExposurePixels pixels;
} ExposureRegion;

static ExposureRegion exposureWholeRegion( CGImageRef image )
{
  int width = (int)CGImageGetWidth( image ), height = (int)CGImageGetHeight( image );
  return (ExposureRegion){ width, height, { 0, 0, width, height } };
}

// The cropRect part of image, in memory of its own: CGImageCreateWithImageInRect
// alone keeps the whole photo's. Sets *region to what it holds. Returns image
// itself, retained, when there's no such part or it can't be copied as it is.
static CGImageRef exposureCopyPart( CGImageRef image, NSArray<NSNumber *> *cropRect,
                                    CGColorSpaceRef space, ExposureRegion *region )
  CF_RETURNS_RETAINED;
static CGImageRef exposureCopyPart( CGImageRef image, NSArray<NSNumber *> *cropRect,
                                    CGColorSpaceRef space, ExposureRegion *region )
{
  *region = exposureWholeRegion( image );
  ExposurePixels pixels;
  // Drawing it in another colour space here would convert the colours before the
  // filter does, and not quite as it does (an HDR photo)
  if ( cropRect.count != 4 || CGImageGetColorSpace( image ) != space
    || !exposurePixelsFor( region->photoWidth, region->photoHeight,
                           cropRect[0].doubleValue, cropRect[1].doubleValue,
                           cropRect[2].doubleValue, cropRect[3].doubleValue, &pixels ) ) {
    return CGImageRetain( image );
  }
  CGImageRef part = CGImageCreateWithImageInRect(
    image, CGRectMake( pixels.x, pixels.y, pixels.width, pixels.height ) );
  CGContextRef context = part
    ? CGBitmapContextCreate( NULL, pixels.width, pixels.height, 8, 0, space,
                             (uint32_t)kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Host )
    : NULL;
  CGImageRef copy = NULL;
  if ( context ) {
    CGContextSetBlendMode( context, kCGBlendModeCopy );
    CGContextDrawImage( context, CGRectMake( 0, 0, pixels.width, pixels.height ), part );
    copy = CGBitmapContextCreateImage( context );
    CGContextRelease( context );
  }
  if ( part ) CGImageRelease( part );
  if ( !copy ) return CGImageRetain( image );
  region->pixels = pixels;
  return copy;
}

// Frames are drawn into a ring of surfaces: one shown, one that may still be
// on screen until the transaction replacing it commits, and one to draw into.
static const int kExposureSurfaceCount = 3;

// A layer and the ring of surfaces it shows. Main thread only.
@interface ExposureFrames : NSObject
@property ( nonatomic, readonly ) CALayer *layer;
@property ( nonatomic, readonly ) float gain;  // of the frame shown, or NAN
@end

@implementation ExposureFrames {
  IOSurfaceRef _surfaces[kExposureSurfaceCount];
  int _shown;     // index in _surfaces of layer.contents, or -1
  int _previous;  // the one shown before it, or -1
}

- (instancetype)initWithLayer:(CALayer *)layer
{
  if ( ( self = [super init] ) ) {
    _layer = layer;
    _gain = NAN;
    _shown = -1;
    _previous = -1;
  }
  return self;
}

- (void)dealloc { [self releaseSurfacesKeepingShown:NO]; }

- (void)releaseSurfacesKeepingShown:(BOOL)keepShown
{
  for ( int i = 0; i < kExposureSurfaceCount; i++ ) {
    if ( !_surfaces[i] || ( keepShown && i == _shown ) ) continue;
    CFRelease( _surfaces[i] );
    _surfaces[i] = NULL;
  }
  _previous = -1;
  if ( !keepShown ) _shown = -1;
}

// What's shown is of an earlier frame of an animation: draw it again
- (void)markStale { _gain = NAN; }

// Drops every surface but the one on screen, so an idle preview holds one frame.
- (void)releaseSpare { [self releaseSurfacesKeepingShown:YES]; }

- (void)clear
{
  _layer.contents = nil;
  _gain = NAN;
  [self releaseSurfacesKeepingShown:NO];
}

// The index of a surface of this size that's neither on screen nor about to
// leave it, or -1.
- (int)freeIndexForWidth:(size_t)width height:(size_t)height space:(CGColorSpaceRef)space
{
  for ( int i = 0; i < kExposureSurfaceCount; i++ ) {
    if ( i == _shown || i == _previous ) continue;
    if ( _surfaces[i] && ( IOSurfaceGetWidth( _surfaces[i] ) != width
      || IOSurfaceGetHeight( _surfaces[i] ) != height ) ) {
      CFRelease( _surfaces[i] );
      _surfaces[i] = NULL;
    }
    if ( !_surfaces[i] ) _surfaces[i] = exposureCreateSurface( width, height, space );
    if ( _surfaces[i] ) return i;
  }
  return -1;
}

- (IOSurfaceRef)surfaceAtIndex:(int)index { return _surfaces[index]; }

- (void)showIndex:(int)index gain:(float)gain
{
  _layer.contents = (__bridge id)_surfaces[index];
  _previous = _shown;
  _shown = index;
  _gain = gain;
}

@end

@implementation ExposureImageView {
  CGImageRef _source;
  CIImage *_sourceImage;
  CGColorSpaceRef _sourceSpace;
  NSString *_sourceUri;     // the uri _source is of
  ExposureRegion _region;   // the part of the photo _source is
  ExposureRegion _wholeRegion;  // the part _whole shows, which trails _region
  ExposureFrames *_whole;   // all of _source
  ExposureFrames *_part;    // what's on screen of it, over that
  CIImage *_draftImage;     // the photo's _draft part, or nil until drawn
  ExposureDraft _draft;
  NSString *_sourceKey;   // uri|maxPixel the source was (or is being) decoded for
  NSUInteger _loadGeneration;
  BOOL _updateScheduled;
  BOOL _rendering;
  BOOL _adjusting;        // the gain moved within the last kExposureSettleSeconds
  BOOL _settleScheduled;
  CFTimeInterval _lastAdjusted;
  id _animation;          // the GIF's CGImageSource, or nil for a still photo
  size_t _frameIndex;     // of the frame _source is
  BOOL _frameScheduled;
}

+ (dispatch_queue_t)renderQueue
{
  static dispatch_queue_t queue;
  static dispatch_once_t once;
  dispatch_once( &once, ^{
    queue = dispatch_queue_create( "org.inaturalist.exposurePreview",
      dispatch_queue_attr_make_with_qos_class( DISPATCH_QUEUE_SERIAL,
                                               QOS_CLASS_USER_INTERACTIVE, 0 ) );
  } );
  return queue;
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if ( ( self = [super initWithFrame:frame] ) ) {
    _gain = 1;
    self.userInteractionEnabled = NO;
    self.backgroundColor = UIColor.clearColor;
    // A layer that isn't a view's own animates every change by default
    NSDictionary *unanimated = @{
      @"contents": [NSNull null], @"bounds": [NSNull null], @"position": [NSNull null],
    };
    CALayer *wholeLayer = [CALayer layer];
    wholeLayer.contentsGravity = kCAGravityResize;
    wholeLayer.minificationFilter = kCAFilterTrilinear;
    wholeLayer.actions = unanimated;
    [self.layer addSublayer:wholeLayer];
    _whole = [[ExposureFrames alloc] initWithLayer:wholeLayer];
    CALayer *partLayer = [CALayer layer];
    partLayer.contentsGravity = kCAGravityResize;
    partLayer.actions = unanimated;
    [self.layer addSublayer:partLayer];
    _part = [[ExposureFrames alloc] initWithLayer:partLayer];
  }
  return self;
}

- (void)dealloc
{
  if ( _source ) CGImageRelease( _source );
  if ( _sourceSpace ) CGColorSpaceRelease( _sourceSpace );
}

- (void)clearContents
{
  [_whole clear];
  [_part clear];
}

- (void)setUri:(NSString *)uri { _uri = [uri copy]; [self scheduleUpdate]; }
- (void)setGain:(double)gain
{
  if ( gain != _gain && _preload && _source ) {
    _adjusting = YES;
    _lastAdjusted = CACurrentMediaTime( );
    [self scheduleSettleAfter:kExposureSettleSeconds];
  }
  _gain = gain;
  [self scheduleUpdate];
}
- (void)setMaxPixelSize:(double)maxPixelSize { _maxPixelSize = maxPixelSize; [self scheduleUpdate]; }
- (void)setCropRect:(NSArray<NSNumber *> *)cropRect
{
  _cropRect = [cropRect copy];
  [self scheduleUpdate];
}
- (void)setPreload:(BOOL)preload { _preload = preload; [self scheduleUpdate]; }

// Props arrive one setter at a time; act once they've all landed.
- (void)scheduleUpdate
{
  if ( _updateScheduled ) return;
  _updateScheduled = YES;
  dispatch_async( dispatch_get_main_queue( ), ^{
    self->_updateScheduled = NO;
    [self update];
  } );
}

- (void)scheduleSettleAfter:(NSTimeInterval)delay
{
  if ( _settleScheduled ) return;
  _settleScheduled = YES;
  __weak ExposureImageView *weakSelf = self;
  dispatch_after( dispatch_time( DISPATCH_TIME_NOW, (int64_t)( delay * NSEC_PER_SEC ) ),
                  dispatch_get_main_queue( ), ^{
    [weakSelf settle];
  } );
}

- (void)settle
{
  _settleScheduled = NO;
  NSTimeInterval left = kExposureSettleSeconds - ( CACurrentMediaTime( ) - _lastAdjusted );
  if ( left > 0.005 ) {
    [self scheduleSettleAfter:left];
    return;
  }
  _adjusting = NO;
  _draftImage = nil;
  [self render];
}

- (BOOL)isNeutral { return fabs( _gain - 1.0 ) < 1e-4; }

- (CGFloat)decodeMaxPixel
{
  CGFloat max = _maxPixelSize > 0 ? _maxPixelSize : kExposurePreviewDefaultMaxPixel;
  return MIN( max, kExposurePreviewLargestMaxPixel );
}

- (void)update
{
  if ( [self isNeutral] ) [self clearContents];
  if ( _uri.length == 0 ) {
    [self dropSource];
    [self clearContents];
    return;
  }
  if ( ![self isNeutral] || _preload ) {
    NSString *key = [NSString stringWithFormat:@"%@|%.0f|%@", _uri, [self decodeMaxPixel],
                                               [_cropRect componentsJoinedByString:@","] ?: @""];
    if ( ![key isEqualToString:_sourceKey] ) {
      // Another size or part of the same photo replaces what's shown once it's
      // drawn, rather than the brightness going out meanwhile
      if ( ![_uri isEqualToString:_sourceUri] ) {
        [self dropSource];
        [self clearContents];
      }
      _sourceKey = key;
      _loadGeneration++;
      [self loadSourceForKey:key uri:_uri maxPixel:[self decodeMaxPixel] cropRect:_cropRect];
      if ( !_source ) return;
    }
  }
  [self render];
  [self scheduleNextFrame];
}

- (void)dropSource
{
  if ( _source ) CGImageRelease( _source );
  if ( _sourceSpace ) CGColorSpaceRelease( _sourceSpace );
  _source = NULL;
  _sourceImage = nil;
  _sourceSpace = NULL;
  _sourceKey = nil;
  _sourceUri = nil;
  _draftImage = nil;
  _adjusting = NO;
  _animation = nil;
  _frameIndex = 0;
  _loadGeneration++;
}

- (void)didMoveToWindow
{
  [super didMoveToWindow];
  [self scheduleNextFrame];
}

// Decodes the frame after the one shown, then shows it once that one has been
// up for its time. Stops where nothing would be seen of it; update and
// didMoveToWindow start it again.
- (void)scheduleNextFrame
{
  if ( _frameScheduled || !_animation || !self.window || [self isNeutral] ) return;
  _frameScheduled = YES;
  id animation = _animation;
  size_t current = _frameIndex;
  CFTimeInterval shownAt = CACurrentMediaTime( );
  __weak ExposureImageView *weakSelf = self;
  dispatch_async( [ExposureImageView renderQueue], ^{
    CGImageSourceRef source = (__bridge CGImageSourceRef)animation;
    size_t next = ( current + 1 ) % CGImageSourceGetCount( source );
    // No faster than the plain GIF beneath is ever drawn
    double delay = fmax( InatGifFrameDelay( source, current ), 1.0 / 60 );
    CGImageRef decoded = CGImageSourceCreateImageAtIndex( source, next,
      (__bridge CFDictionaryRef)@{ (id)kCGImageSourceShouldCacheImmediately: @YES } );
    // Owned by the block below, however it ends
    id frame = CFBridgingRelease( decoded );
    double left = fmax( 0, delay - ( CACurrentMediaTime( ) - shownAt ) );
    dispatch_after( dispatch_time( DISPATCH_TIME_NOW, (int64_t)( left * NSEC_PER_SEC ) ),
                    dispatch_get_main_queue( ), ^{
      [weakSelf showFrame:frame index:next of:animation];
    } );
  } );
}

- (void)showFrame:(id)frame index:(size_t)index of:(id)animation
{
  _frameScheduled = NO;
  if ( animation == _animation ) {
    _frameIndex = index;
    CGImageRef image = (__bridge CGImageRef)frame;
    // One that can't be decoded leaves the frame before it up
    if ( image && _source ) {
      CGImageRelease( _source );
      _source = CGImageRetain( image );
      _sourceImage = [CIImage imageWithCGImage:image];
      _draftImage = nil;
      [_whole markStale];
      [_part markStale];
      [self render];
    }
  }
  [self scheduleNextFrame];
}

// Hands the encoded photo at uri to done, on any queue (nil on failure).
static void exposureLoadData( NSString *uri, void ( ^done )( CGImageSourceRef source ) )
{
  if ( [uri hasPrefix:@"ph://"] ) {
    NSString *localId = [uri substringFromIndex:5];
    PHAsset *asset = [PHAsset fetchAssetsWithLocalIdentifiers:@[localId] options:nil].firstObject;
    if ( !asset ) { done( NULL ); return; }
    PHImageRequestOptions *options = [PHImageRequestOptions new];
    options.networkAccessAllowed = YES;
    options.deliveryMode = PHImageRequestOptionsDeliveryModeHighQualityFormat;
    options.version = PHImageRequestOptionsVersionCurrent;
    [[PHImageManager defaultManager]
      requestImageDataAndOrientationForAsset:asset
                                     options:options
                               resultHandler:^( NSData *data, NSString *uti,
                                                CGImagePropertyOrientation orientation,
                                                NSDictionary *info ) {
      CGImageSourceRef source = data
        ? CGImageSourceCreateWithData( (__bridge CFDataRef)data, NULL )
        : NULL;
      done( source );
      if ( source ) CFRelease( source );
    }];
    return;
  }
  NSURL *url = [uri containsString:@"://"]
    ? [NSURL URLWithString:uri]
    : [NSURL fileURLWithPath:uri];
  if ( !url ) { done( NULL ); return; }
  if ( url.isFileURL ) {
    CGImageSourceRef source = CGImageSourceCreateWithURL( (__bridge CFURLRef)url, NULL );
    done( source );
    if ( source ) CFRelease( source );
    return;
  }
  // From the image cache: the photo beneath has it, or is downloading it
  INatLoadPhotoData( url, ^( NSData *data ) {
    CGImageSourceRef source = data
      ? CGImageSourceCreateWithData( (__bridge CFDataRef)data, NULL )
      : NULL;
    done( source );
    if ( source ) CFRelease( source );
  } );
}

- (void)loadSourceForKey:(NSString *)key
                     uri:(NSString *)uri
                maxPixel:(CGFloat)maxPixel
                cropRect:(NSArray<NSNumber *> *)cropRect
{
  NSUInteger generation = _loadGeneration;
  __weak ExposureImageView *weakSelf = self;
  dispatch_async( dispatch_get_global_queue( QOS_CLASS_USER_INITIATED, 0 ), ^{
    exposureLoadData( uri, ^( CGImageSourceRef imageSource ) {
      // Oriented upright and no larger than maxPixel, as the photo beneath is
      // drawn, so the two line up under "contain".
      NSString *type = imageSource
        ? (__bridge NSString *)CGImageSourceGetType( imageSource )
        : nil;
      BOOL animated = [type isEqualToString:UTTypeGIF.identifier]
        && CGImageSourceGetCount( imageSource ) > 1;
      id animation = animated ? (__bridge id)imageSource : nil;
      // An animation's frames are drawn at their own size, this one like the
      // rest (see scheduleNextFrame)
      CGImageRef decoded = animated
        ? CGImageSourceCreateImageAtIndex( imageSource, 0, NULL )
        : imageSource
        ? CGImageSourceCreateThumbnailAtIndex( imageSource, 0, (__bridge CFDictionaryRef)@{
            (id)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
            (id)kCGImageSourceCreateThumbnailWithTransform: @YES,
            (id)kCGImageSourceShouldCacheImmediately: @YES,
            (id)kCGImageSourceThumbnailMaxPixelSize: @( maxPixel ),
          } )
        : NULL;
      CGColorSpaceRef space = decoded ? drawingColorSpaceFor( decoded ) : NULL;
      ExposureRegion region = { 0 };
      if ( decoded ) {
        // An animation's other frames are shown whole
        CGImageRef part = exposureCopyPart( decoded, animated ? nil : cropRect, space, &region );
        CGImageRelease( decoded );
        decoded = part;
      }
      dispatch_async( dispatch_get_main_queue( ), ^{
        ExposureImageView *view = weakSelf;
        if ( view && view->_loadGeneration == generation
          && [view->_sourceKey isEqualToString:key] && decoded ) {
          if ( view->_source ) CGImageRelease( view->_source );
          if ( view->_sourceSpace ) CGColorSpaceRelease( view->_sourceSpace );
          view->_source = CGImageRetain( decoded );
          view->_sourceImage = [CIImage imageWithCGImage:decoded];
          view->_sourceSpace = CGColorSpaceRetain( space );
          view->_sourceUri = uri;
          view->_region = region;
          view->_animation = animation;
          view->_frameIndex = 0;
          // What's shown, or being drawn, is of the source before this one
          view->_draftImage = nil;
          view->_loadGeneration++;
          [view->_whole markStale];
          [view->_part markStale];
          [view update];
        }
        if ( decoded ) CGImageRelease( decoded );
        if ( space ) CGColorSpaceRelease( space );
      } );
    } );
  } );
}

// Where that part of the photo is drawn in the view's bounds, under "contain".
- (CGRect)rectOfRegion:(ExposureRegion)region
{
  ExposurePlace place = exposurePlaceFor( self.bounds.size.width, self.bounds.size.height,
                                          region.photoWidth, region.photoHeight, region.pixels );
  return CGRectMake( place.x, place.y, place.width, place.height );
}

// Where _source is drawn
- (CGRect)photoRect { return [self rectOfRegion:_region]; }

- (void)layoutSubviews
{
  [super layoutSubviews];
  _whole.layer.frame = [self rectOfRegion:_wholeRegion];
}

// The part of the photo that's on screen now, or NO when it's as well to draw
// the whole photo.
- (BOOL)currentDraft:(ExposureDraft *)draft
{
  UIWindow *window = self.window;
  CGRect photo = [self photoRect];
  if ( !window || CGRectIsEmpty( photo ) ) return NO;
  CGRect visible = [self convertRect:window.bounds fromView:nil];
  for ( UIView *view = self.superview; view; view = view.superview ) {
    if ( view.clipsToBounds ) {
      visible = CGRectIntersection( visible, [self convertRect:view.bounds fromView:view] );
    }
  }
  if ( CGRectIsEmpty( visible ) ) return NO;
  // Points in the view per photo pixel, then screen pixels per point in the
  // view, which the pinch zoom of an ancestor changes
  CGFloat scale = photo.size.width / CGImageGetWidth( _source );
  CGFloat zoom = [self convertRect:photo toView:nil].size.width / photo.size.width;
  return exposureDraftFor(
    (int)CGImageGetWidth( _source ), (int)CGImageGetHeight( _source ),
    ( CGRectGetMinX( visible ) - photo.origin.x ) / scale,
    ( CGRectGetMinY( visible ) - photo.origin.y ) / scale,
    ( CGRectGetMaxX( visible ) - photo.origin.x ) / scale,
    ( CGRectGetMaxY( visible ) - photo.origin.y ) / scale,
    scale * zoom * window.screen.scale, draft );
}

// Draws the current gain, if what's shown isn't of it. One render at a time; a
// gain that arrives meanwhile is drawn next, so a dragged slider always ends on
// its last value without queueing every frame.
- (void)render
{
  if ( _rendering || !_sourceImage || [self isNeutral] ) return;
  float gain = (float)_gain;
  ExposureDraft draft = { 0 };
  BOOL partial = _adjusting && [self currentDraft:&draft];
  if ( partial ) {
    if ( _draftImage && !exposureDraftsEqual( draft, _draft ) ) _draftImage = nil;
    if ( _draftImage && gain == _part.gain ) return;
  } else if ( gain == _whole.gain ) {
    [_part clear];
    if ( !_adjusting && !_animation ) [_whole releaseSpare];
    return;
  }
  ExposureFrames *frames = partial ? _part : _whole;
  size_t width = partial ? draft.drawWidth : CGImageGetWidth( _source );
  size_t height = partial ? draft.drawHeight : CGImageGetHeight( _source );
  int index = [frames freeIndexForWidth:width height:height space:_sourceSpace];
  if ( index < 0 ) return;
  _rendering = YES;
  IOSurfaceRef surface = (IOSurfaceRef)CFRetain( [frames surfaceAtIndex:index] );
  CIImage *photo = _sourceImage;
  CIImage *readyDraft = _draftImage;
  CGColorSpaceRef space = CGColorSpaceRetain( _sourceSpace );
  NSUInteger generation = _loadGeneration;
  __weak ExposureImageView *weakSelf = self;
  dispatch_async( [ExposureImageView renderQueue], ^{
    CIImage *input = photo;
    if ( partial ) input = readyDraft ?: exposureDraftImage( photo, draft, space );
    BOOL drawn = exposureRenderToSurface( input, gain, space, surface );
    CGColorSpaceRelease( space );
    dispatch_async( dispatch_get_main_queue( ), ^{
      ExposureImageView *view = weakSelf;
      if ( view ) {
        [view finishRenderOf:frames index:index surface:surface gain:gain drawn:drawn
                       draft:partial ? input : nil region:draft generation:generation];
      }
      CFRelease( surface );
    } );
  } );
}

- (void)finishRenderOf:(ExposureFrames *)frames
                 index:(int)index
               surface:(IOSurfaceRef)surface
                  gain:(float)gain
                 drawn:(BOOL)drawn
                 draft:(CIImage *)draftImage
                region:(ExposureDraft)region
            generation:(NSUInteger)generation
{
  _rendering = NO;
  if ( _loadGeneration == generation && ![self isNeutral] && drawn
    && [frames surfaceAtIndex:index] == surface ) {
    if ( frames == _part ) {
      if ( _adjusting ) {
        _draftImage = draftImage;
        _draft = region;
      }
      CGRect photo = [self photoRect];
      CGFloat scale = photo.size.width / CGImageGetWidth( _source );
      _part.layer.frame = CGRectMake( photo.origin.x + region.x * scale,
                                      photo.origin.y + region.y * scale,
                                      region.width * scale, region.height * scale );
    } else {
      _wholeRegion = _region;
      _whole.layer.frame = [self photoRect];
    }
    [frames showIndex:index gain:gain];
  } else if ( !drawn ) {
    // Tried again when a prop next changes, rather than over and over
    return;
  }
  if ( [self isNeutral] || !_sourceImage ) return;
  if ( !_adjusting && gain == (float)_gain && frames == _whole ) {
    // The whole photo has caught up: it takes over from the part
    [_part clear];
    if ( !_animation ) [_whole releaseSpare];
    return;
  }
  [self render];
}

@end

@interface ExposureImageViewManager : RCTViewManager
@end

@implementation ExposureImageViewManager

RCT_EXPORT_MODULE( )

RCT_EXPORT_VIEW_PROPERTY( uri, NSString )
RCT_EXPORT_VIEW_PROPERTY( gain, double )
RCT_EXPORT_VIEW_PROPERTY( maxPixelSize, double )
RCT_EXPORT_VIEW_PROPERTY( cropRect, NSArray )
RCT_EXPORT_VIEW_PROPERTY( preload, BOOL )

- (UIView *)view { return [ExposureImageView new]; }

@end
