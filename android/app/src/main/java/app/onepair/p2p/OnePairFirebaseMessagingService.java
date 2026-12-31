package app.onepair.p2p;

import android.content.Context;
import android.content.SharedPreferences;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Collections;
import java.util.Map;
import java.util.Set;

/**
 * Receives content-free call wake-ups. It deliberately does not start WebView/JavaScript:
 * the full-screen notification opens MainActivity and the existing boot path reconnects P2P.
 */
public final class OnePairFirebaseMessagingService extends FirebaseMessagingService {
    @Override
    public void onMessageReceived(RemoteMessage message) {
        Context ctx = getApplicationContext();
        Map<String, String> data = message == null ? null : message.getData();
        OnePairNativePlugin.recordFcmDiagnostic(ctx, "message", "received");
        String callId = data == null ? null : data.get("callId");
        OnePairNativePlugin.recordFcmCallDiagnostic(ctx, callId, "received");

        SharedPreferences prefs = ctx.getSharedPreferences("onepair_fcm", Context.MODE_PRIVATE);
        Set<String> active = prefs.getStringSet("active_pair_ids", Collections.emptySet());
        String rejection = FcmMessageDecision.rejectionReason(data, active);
        if (rejection != null) {
            OnePairNativePlugin.recordFcmDiagnostic(ctx, "message", rejection);
            OnePairNativePlugin.recordFcmCallDiagnostic(ctx, callId, rejection);
            return;
        }

        String pairId = data.get("pairId");
        if ("cancel".equals(data.get("type"))) {
            // Cancellation must still dismiss a notification even if P2P already marked
            // this call handled and the JavaScript layer re-posted its ringing notification.
            OnePairNativePlugin.markCallHandled(ctx, callId);
            OnePairNativePlugin.recordFcmDiagnostic(ctx, "message", "cancel_processed");
            OnePairNativePlugin.recordFcmCallDiagnostic(ctx, callId, "cancel_processed");
            return;
        }
        if (OnePairNativePlugin.isCallHandled(ctx, callId)) {
            OnePairNativePlugin.recordFcmDiagnostic(ctx, "message", "ignored_handled_call");
            OnePairNativePlugin.recordFcmCallDiagnostic(ctx, callId, "ignored_handled_call");
            return;
        }
        String callerName = data.get("callerName");
        if (callerName == null || callerName.trim().isEmpty()) callerName = "Your pair";
        if (callerName.length() > 80) callerName = callerName.substring(0, 80);

        boolean video = "true".equals(data.get("video"));
        OnePairNativePlugin.recordFcmDiagnostic(ctx, "message", "accepted");
        boolean posted = OnePairNativePlugin.showIncomingCall(ctx, callerName, video, pairId, callId);
        OnePairNativePlugin.recordFcmCallDiagnostic(ctx, callId, posted ? "notification_posted" : "notification_failed");
    }
}
