import { useNavigation, useRoute } from "@react-navigation/native";
import type { ErrorWithResponse, INatApiError } from "api/error";
import { fetchRelationships } from "api/relationships";
import type { ApiRelationship, ApiUser } from "api/types";
import { fetchRemoteUser } from "api/users";
import { IDENTIFICATIONS_TAB, OBSERVATIONS_TAB, SPECIES_TAB } from "appConstants/tabs";
import MediaViewerModal from "components/MediaViewer/MediaViewerModal";
import LoginSheet from "components/MyObservations/LoginSheet";
import {
  Body2,
  Body4,
  Button,
  Heading1,
  Heading4,
  INatIconButton,
  List2,
  NewCommunityMemberBadge,
  OverviewCounts,
  ScrollViewWrapper,
  Subheading1,
  UserIcon,
  UserText,
} from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import type { TabStackScreenProps } from "navigation/types";
import type { ExploreTab } from "providers/ExploreContext";
import React, { useCallback, useEffect, useState } from "react";
import User from "realmModels/User";
import { formatLongDate } from "sharedHelpers/dateAndTime";
import { isNewCommunityMember } from "sharedHelpers/isNewCommunityMember";
import { openExternalWebBrowser } from "sharedHelpers/util";
import {
  useAuthenticatedQuery,
  useCurrentUser,
  useTranslation,
} from "sharedHooks";
import useCurrentUserSpeciesCount from "sharedHooks/useCurrentUserSpeciesCount";
import useNavigateToAccountSettings from "sharedHooks/useNavigateToAccountSettings";
import useNavigateToExplore from "sharedHooks/useNavigateToExplore";
import colors from "styles/tailwindColors";

import FollowButtonContainer from "./FollowButtonContainer";
import UnfollowSheet from "./UnfollowSheet";

const USER_URL = "https://www.inaturalist.org/people";

const UserProfile = ( ) => {
  const navigateToExplore = useNavigateToExplore( );
  const navigation = useNavigation <TabStackScreenProps<"UserProfile">["navigation"]>( );
  const currentUser = useCurrentUser( );
  const { params } = useRoute<TabStackScreenProps<"UserProfile">["route"]>();
  const { userId: paramUserId, login } = params;
  const [showLoginSheet, setShowLoginSheet] = useState( false );
  const [showUnfollowSheet, setShowUnfollowSheet] = useState( false );
  const [mediaViewerVisible, setMediaViewerVisible] = useState( false );
  const { t, i18n } = useTranslation( );

  const fetchId = paramUserId || login;
  const {
    data: remoteUser, isError, error, refetch: refetchUser,
  }: {
    data: ApiUser | null;
    isError: boolean;
    error: INatApiError | ErrorWithResponse;
    refetch: ( ) => void;
  } = useAuthenticatedQuery(
    ["fetchRemoteUser", fetchId],
    optsWithAuth => fetchRemoteUser( fetchId, {}, optsWithAuth ),
    {
      enabled: !!fetchId,
    },
  );

  const user = remoteUser || null;
  // Profiles opened by login (e.g. @mentions) have no userId param
  const userId = user?.id ?? paramUserId;

  const relationshipsQueryKey = ["fetchRelationships", user?.login];

  const { data: relationships, refetch }: {
    data: ApiRelationship[] | null;
    refetch: ( ) => void;
  } = useAuthenticatedQuery(
    relationshipsQueryKey,
    optsWithAuth => fetchRelationships( {
      q: user?.login,
      fields: "following,friend_user,id",
      ttl: -1,
      per_page: 500,
    }, optsWithAuth ),
    {
      enabled: !!currentUser,
    },
  );

  const isCurrentUser = !!currentUser && currentUser?.login === user?.login;
  // On your own profile, we show the live species count so it matches My Observations.
  // Other profiles show the user record's cached count.
  const currentUserSpeciesCount = useCurrentUserSpeciesCount( { enabled: isCurrentUser } );
  const navigateToAccountSettings = useNavigateToAccountSettings( { onFinish: refetchUser } );

  const headerRight = useCallback(
    ( ) => ( isCurrentUser
      ? (
        <INatIconButton
          testID="UserProfile.editButton"
          onPress={navigateToAccountSettings}
          icon="pencil"
          color={String( colors?.darkGray )}
          size={22}
          accessibilityLabel={t( "Edit" )}
        />
      )
      : null ),
    [isCurrentUser, navigateToAccountSettings, t],
  );

  useEffect(
    ( ) => navigation.setOptions( { headerRight } ),
    [headerRight, navigation],
  );

  if ( isError && error?.status === 404 ) {
    return (
      <View className="flex-1 items-center justify-center">
        <Heading4>{t( "ERROR" )}</Heading4>
        <List2>{t( "That-user-profile-doesnt-exist" )}</List2>
      </View>
    );
  }

  if ( !user ) {
    return null;
  }

  let hasRelationshipWithCurrentUser;
  if ( relationships?.length > 0 ) {
    hasRelationshipWithCurrentUser = relationships.find(
      relationship => relationship.friendUser.id === userId,
    );
  }

  const exploreUser = ( tab: ExploreTab ) => navigateToExplore( { user, tab } );

  const onObservationPressed = ( ) => exploreUser( OBSERVATIONS_TAB );

  const onSpeciesPressed = ( ) => exploreUser( SPECIES_TAB );

  const onIdentificationsPressed = ( ) => exploreUser( IDENTIFICATIONS_TAB );

  const onJournalPostsPressed = ( ) => {
    navigation.navigate( "Journal", {
      userIcon: User.uri( user ),
      userId: user?.id,
      userLogin: user?.login,
    } );
  };

  return (
    <ScrollViewWrapper testID="UserProfile">
      <View
        className="items-center"
        testID={`UserProfile.${userId}`}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t( "View-photo" )}
          disabled={!user.icon_url}
          onPress={( ) => setMediaViewerVisible( true )}
        >
          <UserIcon uri={User.uri( user )} large />
        </Pressable>
        <View className="flex-row items-center mt-3">
          <Heading1 selectable>{user?.login}</Heading1>
          {isNewCommunityMember( user ) && (
            <NewCommunityMemberBadge testID="UserProfile.NewCommunityMemberBadge" />
          )}
        </View>
        <Subheading1 className="mt-1">{user.name}</Subheading1>
        {( user?.roles || [] ).indexOf( "admin" ) >= 0 && (
          <Heading4 className="mt-1">
            {t( "INATURALIST-STAFF", { inaturalist: "INATURALIST" } )}
          </Heading4>
        )}
      </View>
      <OverviewCounts
        counts={isCurrentUser && typeof currentUserSpeciesCount === "number"
          ? { ...user, species_count: currentUserSpeciesCount }
          : user}
        onObservationPressed={onObservationPressed}
        onSpeciesPressed={onSpeciesPressed}
        onIdentificationsPressed={onIdentificationsPressed}
        onJournalPostsPressed={onJournalPostsPressed}
      />
      <View className="mx-3">
        {currentUser?.login !== user?.login && (
          <View className="mt-[30px]">
            <FollowButtonContainer
              refetchRelationship={refetch}
              relationship={hasRelationshipWithCurrentUser}
              userId={userId}
              setShowLoginSheet={setShowLoginSheet}
              currentUser={currentUser}
              setShowUnfollowSheet={setShowUnfollowSheet}
            />
          </View>
        )}
        { user?.description && (
          <View className="mt-[30px]">
            <Heading4 className="mb-2">{t( "ABOUT" )}</Heading4>
            <UserText text={user?.description} />
          </View>
        ) }
        <View className="mt-8 mb-8">
          <Heading4 className="mb-[11px]">
            {t( "PROJECTS" )}
          </Heading4>
          <Button
            text={t( "VIEW-PROJECTS" )}
            onPress={( ) => navigation.navigate( "ProjectList", {
              userId,
              userLogin: user.login,
            } )}
          />
        </View>
        <View className="mb-8">
          <Heading4 className="mb-[11px]">
            {t( "PEOPLE--title" )}
          </Heading4>
          <Button
            text={t( "VIEW-FOLLOWERS" )}
            onPress={( ) => navigation.navigate( "FollowersList", {
              userId,
              userLogin: user.login,
            } )}
          />
          <Button
            className="mt-6"
            text={t( "VIEW-FOLLOWING" )}
            onPress={( ) => navigation.navigate( "FollowingList", {
              userId,
              userLogin: user.login,
            } )}
          />
        </View>
        <Body2 className="mb-5">
          {t( "Joined-date", { date: formatLongDate( user.created_at, i18n ) } )}
        </Body2>
        <Body2 className="mb-5">
          {t( "Last-Active-date", { date: formatLongDate( user.updated_at, i18n ) } )}
        </Body2>
        {user.site && (
          <Body2 className="mb-5">
            {t( "Affiliation", { site: user.site.name } )}
          </Body2>
        )}
        {/* TODO fix this when we know whether the user is a donor and prefers to show it */}
        {/* {user.monthly_supporter && (
          <Body2 className="mb-5">
            {t( "Monthly-Donor" )}
          </Body2>
        )} */}
        <Body4
          className="underline mt-3 mb-8"
          accessibilityRole="link"
          onPress={async ( ) => openExternalWebBrowser( `${USER_URL}/${user.id}` )}
        >
          {t( "View-in-browser" )}
        </Body4>
      </View>
      <MediaViewerModal
        showModal={mediaViewerVisible}
        onClose={( ) => setMediaViewerVisible( false )}
        photos={[{ url: User.originalUri( user ) }]}
      />
      {showLoginSheet && <LoginSheet setShowLoginSheet={setShowLoginSheet} />}
      {showUnfollowSheet && (
        <UnfollowSheet
          relationship={hasRelationshipWithCurrentUser}
          setShowUnfollowSheet={setShowUnfollowSheet}
          refetchRelationship={refetch}
        />
      )}
    </ScrollViewWrapper>
  );
};

export default UserProfile;
