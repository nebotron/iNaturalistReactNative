import type { AnnotationChoice, AnnotationTerm } from "components/ObsEdit/helpers/annotations";
import { isChosen, isLocked, toggleChoice } from "components/ObsEdit/helpers/annotations";
import {
  Body3, BottomSheet, Button, Checkbox, Heading3,
} from "components/SharedComponents";
import { View } from "components/styledComponents";
import React, { useState } from "react";
import useTranslation from "sharedHooks/useTranslation";

const NO_CHOICES: AnnotationChoice[] = [];

interface Props {
  initialChoices: AnnotationChoice[];
  // Among the initial choices, those someone else made, which have to stay
  lockedChoices?: AnnotationChoice[];
  onPressClose: ( ) => void;
  terms: AnnotationTerm[];
  updateChoices: ( _choices: AnnotationChoice[] ) => void;
}

const AnnotationsSheet = ( {
  initialChoices,
  lockedChoices = NO_CHOICES,
  onPressClose,
  terms,
  updateChoices,
}: Props ) => {
  const { t } = useTranslation( );
  const [choices, setChoices] = useState( initialChoices );
  const isDirty = choices.length !== initialChoices.length
    || choices.some( c => !isChosen( initialChoices, c.termId, c.valueId ) );

  return (
    <BottomSheet headerText={t( "ANNOTATIONS" )} onPressClose={onPressClose}>
      <View className="p-5">
        {lockedChoices.length > 0 && (
          <Body3 className="mb-5">{t( "You-can-only-change-annotations-you-added" )}</Body3>
        )}
        {terms.map( term => (
          <View key={term.id} className="mb-3">
            <Heading3 className="mb-4">{term.label}</Heading3>
            {term.values.map( value => (
              <View key={value.id} className="mb-4">
                <Checkbox
                  disabled={isLocked( lockedChoices, term, value )}
                  accessibilityLabel={`${term.label}: ${value.label}`}
                  text={value.label}
                  isChecked={isChosen( choices, term.id, value.id )}
                  onPress={( ) => setChoices( current => toggleChoice( current, term, value ) )}
                />
              </View>
            ) )}
          </View>
        ) )}
        <Button
          level="primary"
          disabled={!isDirty}
          onPress={( ) => {
            updateChoices( choices );
            onPressClose( );
          }}
          text={t( "CONFIRM" )}
          accessibilityLabel={t( "CONFIRM" )}
        />
      </View>
    </BottomSheet>
  );
};

export default AnnotationsSheet;
