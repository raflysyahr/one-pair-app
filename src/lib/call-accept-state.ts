/** True only while this exact incoming call is being accepted. */
export const shouldSuppressIncomingCallAlert = (
  phase: string,
  callId: string,
  acceptingCallId: string | null
): boolean => phase === 'incoming' && !!callId && callId === acceptingCallId
