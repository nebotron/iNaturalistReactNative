export interface CaptiveObservation {
  captive?: boolean | null;
  captive_flag?: boolean | null;
  latitude?: number | null;
}

// captive_flag is the owner's vote and captive the server's result. Rails
// ignores an uploaded captive_flag of false, so a local "wild" can't
// override a captive result
export const isCaptive = ( observation?: CaptiveObservation | null ): boolean => (
  observation?.captive_flag === true || observation?.captive === true
);

// Whether suggestions start out using the observation's location. Captive and
// cultivated organisms are often far from where the species lives in the wild,
// so location would rule out the right answer.
export const usesLocationByDefault = ( observation?: CaptiveObservation | null ): boolean => (
  !!observation?.latitude && !isCaptive( observation )
);
