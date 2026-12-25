package app.onepair.p2p;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/**
 * Receives content-free call wake-ups. It deliberately does not start WebView/JavaScript:
 * the full-screen notification opens MainActivity and the existing boot path reconnects P2P.
 */
public final class OnePairFirebaseMessagingService extends FirebaseMessagingService {
    @Override
    public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        if (data == null || !"call".equals(data.get("type"))) return;

        String pairId = data.get("pairId");
        if (pairId == null || pairId.isEmpty() || pairId.length() > 128) return;
        if (!OnePairNativePlugin.isActivePair(getApplicationContext(), pairId)) return;

        String callerName = data.get("callerName");
        if (callerName == null || callerName.trim().isEmpty()) callerName = "Your pair";
        if (callerName.length() > 80) callerName = callerName.substring(0, 80);

        boolean video = "true".equals(data.get("video"));
        OnePairNativePlugin.showIncomingCall(
            getApplicationContext(),
            callerName,
            video,
            pairId
        );
    }
}
