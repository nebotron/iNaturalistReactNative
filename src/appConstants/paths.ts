import { CachesDirectoryPath, DocumentDirectoryPath } from "@dr.pogodin/react-native-fs";

export const computerVisionPath = `${DocumentDirectoryPath}/computerVisionSuggestions`;

// note: when changing naming from gallery to photoLibrary in issue MOB-431,
// this galleryPhotos path was intentionally left as-is, to avoid any issues
// with cleaning caches
export const photoLibraryPhotosPath = `${DocumentDirectoryPath}/galleryPhotos`;

export const photoUploadPath = `${DocumentDirectoryPath}/photoUploads`;

export const rotatedOriginalPhotosPath = `${DocumentDirectoryPath}/rotatedOriginalPhotos`;

export const sentinelFilePath = `${DocumentDirectoryPath}/sentinelFiles`;

export const soundUploadPath = `${DocumentDirectoryPath}/soundUploads`;

export const rollbackPhotosPath = `${DocumentDirectoryPath}/rollbackPhotos`;

// Originals copied off a USB drive, kept until faved or expired (usbStaging.ts)
export const usbStagingPath = `${DocumentDirectoryPath}/usbStaging`;

// Photos waiting to be sent to train the subject detector (importCropSamples.ts)
export const importCropsPath = `${DocumentDirectoryPath}/importCrops`;

export const videoLibraryPath = `${DocumentDirectoryPath}/videoLibrary`;

export const cropSourcesPath = `${CachesDirectoryPath}/inatCropSources`;

export const brightnessAdjustedPath = `${CachesDirectoryPath}/inatBrightnessAdjusted`;

export const deviceThumbnailsPath = `${CachesDirectoryPath}/inatDeviceThumbnails`;

// faster-image's (Nuke's) disk cache of remote images. AudioBirdId.m keeps its
// playback copies of sounds here too, as .caf files.
export const remoteImageCachePath = `${CachesDirectoryPath}/com.github.kean.Nuke.DataCache`;
