import type { TFunction } from "i18next";
import type { StorageCategory } from "sharedHelpers/storageBreakdown";

// Each storage category's name and description
const storageCategoryText = ( t: TFunction ): Record<StorageCategory, [string, string]> => ( {
  photos: [t( "Observation-photos--storage" ), t( "Observation-photos--storage-description" )],
  sounds: [t( "Observation-sounds--storage" ), t( "Observation-sounds--storage-description" )],
  videos: [t( "Videos--storage" ), t( "Videos--storage-description" )],
  usbImports: [t( "USB-imports--storage" ), t( "USB-imports--storage-description" )],
  audioId: [t( "Audio-ID-clips--storage" ), t( "Audio-ID-clips--storage-description" )],
  database: [t( "Database--storage" ), t( "Database--storage-description" )],
  appSettings: [t( "App-settings--storage" ), t( "App-settings--storage-description" )],
  temporaryPhotos: [
    t( "Temporary-photos--storage" ),
    t( "Temporary-photos--storage-description" ),
  ],
  aiModels: [t( "AI-models--storage" ), t( "AI-models--storage-description" )],
  cache: [t( "Cache--storage" ), t( "Cache--storage-description" )],
  app: [t( "App--storage" ), t( "App--storage-description" )],
  other: [t( "Other--storage" ), t( "Other--storage-description" )],
} );

export default storageCategoryText;
