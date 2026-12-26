package app.onepair.p2p;

import org.junit.Test;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

public class FcmMessageDecisionTest {
    private Map<String, String> callData(String pairId) {
        Map<String, String> data = new HashMap<>();
        data.put("type", "call");
        data.put("pairId", pairId);
        return data;
    }

    @Test
    public void rejectsMissingOrNonCallData() {
        assertEquals("ignored_empty_data", FcmMessageDecision.rejectionReason(null, Collections.emptySet()));
        Map<String, String> data = callData("pair-1");
        data.put("type", "message");
        assertEquals("ignored_wrong_type", FcmMessageDecision.rejectionReason(data, Set.of("pair-1")));
    }

    @Test
    public void rejectsInvalidPairIds() {
        assertEquals("ignored_invalid_pair", FcmMessageDecision.rejectionReason(callData(""), Set.of()));
        assertEquals("ignored_invalid_pair", FcmMessageDecision.rejectionReason(callData("bad\n-id"), Set.of()));
        assertEquals("ignored_invalid_pair", FcmMessageDecision.rejectionReason(callData("x".repeat(129)), Set.of()));
    }

    @Test
    public void rejectsPairNotInNativeAllowlist() {
        assertEquals("ignored_inactive_pair", FcmMessageDecision.rejectionReason(callData("pair-1"), Set.of("pair-2")));
    }

    @Test
    public void acceptsCallForActivePair() {
        assertNull(FcmMessageDecision.rejectionReason(callData("pair-1"), Set.of("pair-1")));
    }
}
