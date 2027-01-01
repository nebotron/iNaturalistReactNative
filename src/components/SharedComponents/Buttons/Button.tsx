import { tailwindFontBold } from "appConstants/fontFamilies";
import { ActivityIndicator, Heading4, INatIcon } from "components/SharedComponents";
import { Pressable, View } from "components/styledComponents";
import { getCurrentRoute } from "navigation/navigationUtils";
import type { ReactElement } from "react";
import React, { useEffect, useRef, useState } from "react";
import type { AccessibilityRole, GestureResponderEvent, ViewStyle } from "react-native";
import { log } from "sharedHelpers/logger";
import colors from "styles/tailwindColors";
import { twMerge } from "tailwind-merge";

const logger = log.extend( "Button" );

// Reports an otherwise invisible failure: a healthy JS thread and a button
// that has latched, which is what "the app stopped responding to taps until I
// restarted it" looks like. A disabled Pressable never fires onPress, so a
// latched button emits nothing on its own — it has to be noticed from the
// state that latched.
//
// Only these two flags are watched, never the caller's `disabled` prop: plenty
// of buttons are legitimately disabled for minutes (a form waiting on a field),
// so watching that would be noise. These two have a bounded honest duration.

// isProcessing is the debounce latch, released debounceTime (300ms) after a
// press. Anything near this is a bug by construction.
const STUCK_PROCESSING_MS = 10_000;
// `loading` is the caller waiting on real work — an upload, a Photos-library
// delete — so it needs room. Past this the await it hangs on is not coming
// back, and the button is dead for the life of the screen.
const STUCK_LOADING_MS = 120_000;

const useStuckWatchdog = ( latched: boolean, marker: string, text: string, forMs: number ) => {
  useEffect( ( ) => {
    if ( !latched ) { return ( ) => undefined; }
    const timer = setTimeout( ( ) => {
      logger.errorWithExtra( marker, {
        text,
        screen: getCurrentRoute( )?.name ?? "unknown",
        forMs,
      } );
    }, forMs );
    return ( ) => clearTimeout( timer );
  }, [latched, marker, text, forMs] );
};

interface ButtonProps {
  accessibilityHint?: string;
  accessibilityLabel?: string;
  accessibilityRole?: AccessibilityRole;
  style?: ViewStyle;
  className?: string;
  disabled?: boolean;
  forceDark?: boolean;
  icon?: ReactElement;
  iconPosition?: string;
  level?: string;
  loading?: boolean;
  onPress: ( _event?: GestureResponderEvent ) => void;
  testID?: string;
  text: string;
  textClassName?: string;
  dropdown?: boolean;
  maxFontSizeMultiplier?: number;
  adjustsFontSizeToFit?: boolean;
  debounceTime?: number;
  preventMultipleTaps?: boolean;
}

const setStyles = ( {
  className,
  disabled,
  forceDark,
  isFocus,
  isPrimary,
  isNeutralLight,
  isWarning,
}: {
  className?: string;
  disabled?: boolean;
  forceDark?: boolean;
  isFocus: boolean;
  isPrimary: boolean;
  isNeutralLight: boolean;
  isWarning: boolean;
} ) => {
  const buttonClasses = [
    "max-w-[500px]",
    "active:opacity-75",
    "flex-row",
    "items-center",
    "justify-center",
    "px-[10px]",
    "py-[13px]",
    "rounded-lg",
    tailwindFontBold,
  ];
  const textClasses = [
    "text-center",
    disabled
      ? "text-white/50"
      : "text-white",
  ];

  if ( isWarning ) {
    buttonClasses.push( disabled
      ? "bg-warningRedDisabled"
      : "bg-warningRed" );
  } else if ( isPrimary ) {
    if ( forceDark ) {
      buttonClasses.push( disabled
        ? "bg-mediumGray"
        : "bg-white" );
      textClasses.push( disabled
        ? "text-darkGray/50"
        : "text-darkGray" );
    } else {
      buttonClasses.push( disabled
        ? "bg-darkGrayDisabled"
        : "bg-darkGray" );
      textClasses.push( disabled
        ? "text-white/50"
        : "text-white" );
    }
  } else if ( isFocus ) {
    if ( forceDark ) {
      buttonClasses.push( disabled
        ? "bg-inatGreenDisabledDark"
        : "bg-inatGreen" );
    } else {
      buttonClasses.push( disabled
        ? "bg-inatGreenDisabled"
        : "bg-inatGreen" );
    }
  } else if ( isNeutralLight ) {
    buttonClasses.push( "border bg-white" );
    buttonClasses.push( disabled
      ? "border-lightGray"
      : "border-mediumGray" );
    textClasses.push( disabled
      ? "text-darkGrayDisabled"
      : "text-darkGray" );
  } else {
    buttonClasses.push( "border border-[3px]" );
    buttonClasses.push( disabled
      ? "border-darkGrayDisabled"
      : "border-darkGray bg-white" );
    textClasses.push( disabled
      ? "text-darkGrayDisabled"
      : "text-darkGray" );
  }

  // classnames are resolved with twMerge's "last-wins" so user overrides should go last
  if ( className ) {
    buttonClasses.push( className );
  }

  return { buttonClasses, textClasses };
};

const activityIndicatorColor = ( {
  forceDark, isPrimary, isWarning, isFocus,
}: {
  forceDark?: boolean;
  isPrimary: boolean;
  isWarning: boolean;
  isFocus: boolean;
} ) => {
  if ( isPrimary ) {
    // forceDark primary is a white button, so it needs a dark spinner
    return forceDark
      ? colors.darkGray
      : colors.white;
  }
  if ( isFocus ) {
    return colors.white;
  }
  if ( isWarning ) {
    return colors.white;
  }
  // Default color of ActivityIndicator is primary anyways, but we need to return something
  return colors.darkGray;
};

const Button = ( {
  accessibilityHint,
  accessibilityLabel,
  accessibilityRole,
  style,
  className,
  disabled = false,
  forceDark,
  icon,
  iconPosition = "left",
  level = "neutral",
  loading,
  onPress,
  testID,
  text,
  textClassName,
  dropdown,
  maxFontSizeMultiplier = 1.5,
  adjustsFontSizeToFit = false,
  debounceTime = 300,
  preventMultipleTaps = true,
}: ButtonProps ) => {
  const [isProcessing, setIsProcessing] = useState( false );
  const onPressRef = useRef( onPress );
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>( null );

  onPressRef.current = onPress;

  useEffect( ( ) => ( ) => {
    if ( resetTimer.current ) { clearTimeout( resetTimer.current ); }
  }, [] );

  useStuckWatchdog( isProcessing, "button_stuck_processing", text, STUCK_PROCESSING_MS );
  useStuckWatchdog( !!loading, "button_stuck_loading", text, STUCK_LOADING_MS );

  const isPrimary = level === "primary";
  const isWarning = level === "warning";
  const isFocus = level === "focus";
  const isNeutralLight = level === "neutral-light";
  const isNeutral = !isPrimary && !isWarning && !isFocus && !isNeutralLight;
  const { buttonClasses, textClasses } = setStyles( {
    className,
    disabled,
    forceDark,
    isFocus,
    isPrimary,
    isNeutralLight,
    isWarning,
  } );

  const handlePress = ( event?: GestureResponderEvent ) => {
    if ( !preventMultipleTaps ) {
      return onPressRef.current( event );
    }

    setIsProcessing( true );
    // Schedule the re-enable *before* running the handler, so a handler that
    // throws (e.g. reading a Realm object the write behind it just invalidated)
    // can't leave the button disabled while its screen stays mounted. Error
    // boundaries don't see throws from event handlers.
    resetTimer.current = setTimeout( ( ) => {
      resetTimer.current = null;
      setIsProcessing( false );
    }, debounceTime );

    try {
      onPressRef.current( event );
    } catch ( error ) {
      // Rethrown so dev builds still redbox; logged because in a release build
      // this is otherwise completely silent.
      logger.errorWithExtra( "button_press_threw", error, { text } );
      throw error;
    }
    return null;
  };

  const isDisabled = disabled || ( preventMultipleTaps && isProcessing );

  return (
    <Pressable
      style={style}
      onPress={handlePress}
      // twMerge so later classes win conflicts (e.g. level-specific bg-*
      // over a caller bg-*), like class order resolved in nativewind 2
      className={twMerge( ...buttonClasses )}
      disabled={isDisabled}
      testID={testID}
      // has no accessibilityLabel prop because then the button text is read as label
      accessibilityRole={accessibilityRole || "button"}
      accessibilityState={{ disabled: isDisabled }}
      accessibilityHint={accessibilityHint}
      accessibilityLabel={accessibilityLabel}
    >
      {loading && (
        <ActivityIndicator
          size={18}
          className="mr-3 absolute right-0"
          color={!isNeutral
            ? activityIndicatorColor( {
              forceDark, isPrimary, isWarning, isFocus,
            } )
            : undefined}
        />
      )}
      {( icon && iconPosition === "left" ) && (
        <View className="mr-[14px]">
          {icon}
        </View>
      )}
      <Heading4
        className={twMerge( ...textClasses, textClassName )}
        testID={`${testID || "RNButton"}.text`}
        maxFontSizeMultiplier={maxFontSizeMultiplier}
        adjustsFontSizeToFit={adjustsFontSizeToFit}
        numberOfLines={3}
      >
        {text}
      </Heading4>
      {( icon && iconPosition === "right" ) && (
        <View className="ml-[14px]">
          {icon}
        </View>
      )}
      {dropdown && (
        <View className="ml-2 mb-1">
          <INatIcon
            name="caret"
            size={10}
          />
        </View>
      )}
    </Pressable>
  );
};

export default Button;
