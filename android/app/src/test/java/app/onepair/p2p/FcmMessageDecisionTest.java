package app.onepair.p2p;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

public class FcmMessageDecisionTest {
    private Map<String, String> callData(String pairId) {
        Map<String, String> data = new HashMap<>();
        data.put("type", "call");
        data.put("pairId", pairId);
        data.put("callId", "call_123");
        return data;
    }

    private Set<String> set(String... values) {
        return new HashSet<>(Arrays.asList(values));
    }

    @Test
    public void rejectsMissingOrNonCallData() {
        assertEquals("ignored_empty_data", FcmMessageDecision.rejectionReason(null, Collections.emptySet()));
        Map<String, String> data = callData("pair-1");
        data.put("type", "message");
        assertEquals("ignored_wrong_type", FcmMessageDecision.rejectionReason(data, set("pair-1")));
    }

    @Test
    public void rejectsMissingOrInvalidCallIds() {
        Map<String, String> data = callData("pair-1");
        data.remove("callId");
        assertEquals("ignored_invalid_call_id", FcmMessageDecision.rejectionReason(data, set("pair-1")));
        data.put("callId", "");
        assertEquals("ignored_invalid_call_id", FcmMessageDecision.rejectionReason(data, set("pair-1")));
        data.put("callId", "bad call id");
        assertEquals("ignored_invalid_call_id", FcmMessageDecision.rejectionReason(data, set("pair-1")));
    }

    @Test
    public void rejectsInvalidPairIds() {
        assertEquals("ignored_invalid_pair", FcmMessageDecision.rejectionReason(callData(""), Collections.emptySet()));
        assertEquals("ignored_invalid_pair", FcmMessageDecision.rejectionReason(callData("bad\n-id"), Collections.emptySet()));
        String longId = new String(new char[129]).replace('\0', 'x');
        assertEquals("ignored_invalid_pair", FcmMessageDecision.rejectionReason(callData(longId), Collections.emptySet()));
    }

    @Test
    public void rejectsPairNotInNativeAllowlist() {
        assertEquals("ignored_inactive_pair", FcmMessageDecision.rejectionReason(callData("pair-1"), set("pair-2")));
    }

    @Test
    public void acceptsCancellationForActivePair() {
        Map<String, String> data = callData("pair-1");
        data.put("type", "cancel");
        assertNull(FcmMessageDecision.rejectionReason(data, set("pair-1")));
    }

    @Test
    public void rejectsUnknownMessageTypes() {
        Map<String, String> data = callData("pair-1");
        data.put("type", "other");
        assertEquals("ignored_wrong_type", FcmMessageDecision.rejectionReason(data, set("pair-1")));
    }

    @Test
    public void acceptsCallForActivePair() {
        assertNull(FcmMessageDecision.rejectionReason(callData("pair-1"), set("pair-1")));
    }
}
