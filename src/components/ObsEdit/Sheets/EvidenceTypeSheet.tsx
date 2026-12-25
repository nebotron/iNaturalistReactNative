import type { EvidenceAnnotationType } from "components/ObsEdit/helpers/evidenceAnnotations";
import { toggleEvidenceType } from "components/ObsEdit/helpers/evidenceAnnotations";
import { BottomSheet, Button, Checkbox } from "components/SharedComponents";
import { View } from "components/styledComponents";
import React, { useState } from "react";
import useTranslation from "sharedHooks/useTranslation";

interface Props {
  onPressClose: ( ) => void;
  options: { label: string; value: EvidenceAnnotationType }[];
  selectedValues: EvidenceAnnotationType[];
  updateEvidenceTypes: ( _types: EvidenceAnnotationType[] ) => void;
}

const EvidenceTypeSheet = ( {
  onPressClose,
  options,
  selectedValues,
  updateEvidenceTypes,
}: Props ) => {
  const { t } = useTranslation( );
  const [checked, setChecked] = useState( selectedValues );
  const isDirty = checked.length !== selectedValues.length
    || checked.some( value => !selectedValues.includes( value ) );

  return (
    <BottomSheet headerText={t( "EVIDENCE-TYPE" )} onPressClose={onPressClose}>
      <View className="p-5">
        {options.map( ( { label, value } ) => (
          <View key={value} className="mb-4">
            <Checkbox
              accessibilityLabel={label}
              text={label}
              isChecked={checked.includes( value )}
              onPress={( ) => setChecked( current => toggleEvidenceType( current, value ) )}
            />
          </View>
        ) )}
        <Button
          level="primary"
          disabled={!isDirty}
          onPress={( ) => {
            updateEvidenceTypes( checked );
            onPressClose( );
          }}
          text={t( "CONFIRM" )}
          accessibilityLabel={t( "CONFIRM" )}
        />
      </View>
    </BottomSheet>
  );
};

export default EvidenceTypeSheet;
