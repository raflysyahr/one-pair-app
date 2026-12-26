package app.onepair.p2p;

import java.util.Map;
import java.util.Set;

/** Pure validation for incoming FCM data so all rejection paths can be unit-tested. */
final class FcmMessageDecision {
    private FcmMessageDecision() {}

    static String rejectionReason(Map<String, String> data, Set<String> activePairIds) {
        if (data == null) return "ignored_empty_data";
        if (!"call".equals(data.get("type"))) return "ignored_wrong_type";
        String pairId = data.get("pairId");
        if (pairId == null || pairId.isEmpty() || pairId.length() > 128) return "ignored_invalid_pair";
        for (int i = 0; i < pairId.length(); i++) {
            char ch = pairId.charAt(i);
            if (ch < 0x20 || ch == 0x7f) return "ignored_invalid_pair";
        }
        if (activePairIds == null || !activePairIds.contains(pairId)) return "ignored_inactive_pair";
        return null;
    }
}
