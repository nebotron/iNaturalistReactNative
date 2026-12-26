import type { RouteProp } from "@react-navigation/native";
import { useRoute } from "@react-navigation/native";
import type { ListRenderItemInfo } from "@shopify/flash-list";
import {
  ActivityIndicator,
  Body1,
  Body2,
  Body3,
  Body4,
  CustomFlashList,
  Heading4,
  Tabs,
} from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import type { TabStackParamList } from "navigation/types";
import React, {
  useCallback, useEffect, useMemo, useState,
} from "react";
import { formatObsFieldDatetime } from "sharedHelpers/dateAndTime";
import type { StorageFile, StorageFileSort } from "sharedHelpers/storageFiles";
import {
  formatFileSize, getStorageFiles, sortStorageFiles,
} from "sharedHelpers/storageFiles";
import { useTranslation } from "sharedHooks";

import storageCategoryText from "./storageCategoryText";
import StorageFileModal from "./StorageFileModal";
import StorageFileThumbnail from "./StorageFileThumbnail";

const keyExtractor = ( file: StorageFile ) => file.path;

// The files behind one category of the storage breakdown, with their sizes
// and when they were last used
const StorageCategoryFiles = ( ) => {
  const { t } = useTranslation( );
  const { params: { category } } = useRoute<RouteProp<
    TabStackParamList, "StorageCategoryFiles"
  >>( );
  const [files, setFiles] = useState<StorageFile[] | null>( null );
  const [failed, setFailed] = useState( false );
  const [sort, setSort] = useState<StorageFileSort>( "largest" );
  const [openFile, setOpenFile] = useState<StorageFile | null>( null );

  useEffect( ( ) => {
    let cancelled = false;
    getStorageFiles( category )
      .then( result => { if ( !cancelled ) setFiles( result ); } )
      .catch( ( ) => { if ( !cancelled ) setFailed( true ); } );
    return ( ) => { cancelled = true; };
  }, [category] );

  const sortedFiles = useMemo( ( ) => sortStorageFiles( files ?? [], sort ), [files, sort] );
  const totalBytes = useMemo(
    ( ) => ( files ?? [] ).reduce( ( sum, { bytes } ) => sum + bytes, 0 ),
    [files],
  );

  const dateText = useCallback( ( file: StorageFile ) => {
    if ( file.lastUsedAt ) {
      return t( "Last-used-date", {
        date: formatObsFieldDatetime( new Date( file.lastUsedAt ) ),
      } );
    }
    return file.modifiedAt
      ? t( "Modified-date", { date: formatObsFieldDatetime( new Date( file.modifiedAt ) ) } )
      : null;
  }, [t] );

  const renderItem = useCallback( ( { item }: ListRenderItemInfo<StorageFile> ) => {
    const size = formatFileSize( item.bytes );
    const date = dateText( item );
    return (
      <View className="flex-row items-center px-4 py-2">
        {/* Beside the button rather than in it, so a sound's play button can
            be reached by a screen reader */}
        {item.kind === "sound" && <StorageFileThumbnail file={item} />}
        <Pressable
          className="flex-1 flex-row items-center"
          accessibilityRole="button"
          accessibilityLabel={[item.name, size, date].filter( Boolean ).join( ", " )}
          accessibilityHint={t( "Shows-the-file-and-its-details" )}
          onPress={( ) => setOpenFile( item )}
        >
          {item.kind !== "sound" && <StorageFileThumbnail file={item} />}
          <View className="flex-1 ml-3">
            <Body2>{size}</Body2>
            {date && <Body4 className="mt-1">{date}</Body4>}
            <Body4 className="mt-1" numberOfLines={1} ellipsizeMode="middle">
              {item.name}
            </Body4>
          </View>
        </Pressable>
      </View>
    );
  }, [dateText, t] );

  if ( failed ) {
    return (
      <View className="p-4">
        <Body1>{t( "Storage-usage-could-not-be-measured" )}</Body1>
      </View>
    );
  }

  if ( !files ) {
    return (
      <View className="flex-1 items-center justify-center p-4">
        <ActivityIndicator size={50} />
        <Body3 className="mt-4">{t( "Measuring-storage" )}</Body3>
      </View>
    );
  }

  const [label, description] = storageCategoryText( t )[category];
  const tabs = ( [
    ["largest", t( "LARGEST--storage" )],
    ["recent", t( "RECENT--storage" )],
    ["oldest", t( "OLDEST--storage" )],
  ] as [StorageFileSort, string][] ).map( ( [id, text] ) => ( {
    id, text, onPress: ( ) => setSort( id ),
  } ) );

  return (
    <View className="flex-1 bg-white">
      <View className="px-4 pt-4">
        <Heading4>{label}</Heading4>
        <Body4 className="mt-1">{description}</Body4>
        <Body2 className="mt-2">
          {t( "X-files-size", { count: files.length, size: formatFileSize( totalBytes ) } )}
        </Body2>
      </View>
      <Tabs activeId={sort} tabs={tabs} />
      <View className="flex-1">
        <CustomFlashList
          // A new list per order, so it starts from the top
          key={sort}
          data={sortedFiles}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          ListEmptyComponent={(
            <Body1 className="p-4 text-center">{t( "No-files--storage" )}</Body1>
          )}
        />
      </View>
      <StorageFileModal file={openFile} onClose={( ) => setOpenFile( null )} />
    </View>
  );
};

export default StorageCategoryFiles;
