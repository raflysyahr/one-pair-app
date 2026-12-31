package app.onepair.p2p;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.ResultReceiver;
import android.provider.Settings;
import android.util.Base64;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

import androidx.activity.result.ActivityResult;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.messaging.FirebaseMessaging;

import java.io.IOException;
import java.io.OutputStream;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/**
 * Native glue for things the web layer can't do well on Android:
 *  • instant notifications (LocalNotifications routes "now" through AlarmManager → up to a minute late)
 *  • a ringing, full-screen incoming-call notification with Answer / Decline
 *  • the keep-alive foreground service and battery-optimisation exemption
 *  • saving files (backups, chat attachments) through the system "Save as" picker
 */
@CapacitorPlugin(name = "OnePairNative")
public class OnePairNativePlugin extends Plugin {
    static final String CH_MESSAGES = "messages";
    static final String CH_CALLS = "calls_v1";
    static final int CALL_ID = 7000;
    static final String ACTION_DECLINE = "app.onepair.p2p.CALL_DECLINE";
    static final String EXTRA_CALL_ACTION = "onepair_call_action";
    static final String EXTRA_ROUTE = "onepair_route";
    static final String EXTRA_PAIR_ID = "onepair_pair_id";
    static final String EXTRA_CALL_ID = "onepair_call_id";

    private static OnePairNativePlugin instance;
    private static String pendingAction;
    private static String pendingActionPairId;
    private static final Object HANDLED_CALL_LOCK = new Object();
    private static final long HANDLED_CALL_TTL_MS = 5 * 60 * 1000L;
    private static String pendingRoute;
    private BroadcastReceiver declineReceiver;

    @Override
    public void load() {
        instance = this;
        createChannels(getContext());
        declineReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                String callId = i.getStringExtra(EXTRA_CALL_ID);
                markCallHandled(c, callId);
                stopRinging(c);
                emitCallAction("decline", i.getStringExtra(EXTRA_PAIR_ID));
            }
        };
        ContextCompat.registerReceiver(getContext(), declineReceiver, new IntentFilter(ACTION_DECLINE), ContextCompat.RECEIVER_NOT_EXPORTED);
        if (pendingAction != null) {
            emitCallAction(pendingAction, pendingActionPairId);
            pendingAction = null;
            pendingActionPairId = null;
        }
        if (pendingRoute != null) {
            emitRoute(pendingRoute);
            pendingRoute = null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        try {
            getContext().unregisterReceiver(declineReceiver);
        } catch (Exception ignored) {
        }
        if (instance == this) instance = null;
    }

    static void createChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CH_MESSAGES) == null) {
            NotificationChannel m = new NotificationChannel(CH_MESSAGES, "Messages & touches", NotificationManager.IMPORTANCE_HIGH);
            m.setDescription("New messages, touches and missed calls from your pair");
            m.enableVibration(true);
            m.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
            nm.createNotificationChannel(m);
        }
        if (nm.getNotificationChannel(CH_CALLS) == null) {
            NotificationChannel c = new NotificationChannel(CH_CALLS, "Incoming calls", NotificationManager.IMPORTANCE_HIGH);
            c.setDescription("Rings when your pair calls you");
            Uri ring = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            c.setSound(ring, new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build());
            c.enableVibration(true);
            c.setVibrationPattern(new long[]{0, 800, 600, 800, 600, 800});
            c.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(c);
        }
        KeepAliveService.ensureChannel(ctx);
    }

    /** Called by MainActivity for launches/new intents (Answer action, full-screen call intent). */
    static void handleIntent(Activity activity, Intent intent) {
        if (intent == null) return;
        String route = intent.getStringExtra(EXTRA_ROUTE);
        if (route != null) {
            intent.removeExtra(EXTRA_ROUTE);
            if (instance != null) instance.emitRoute(route);
            else pendingRoute = route;
        }
        String action = intent.getStringExtra(EXTRA_CALL_ACTION);
        String pairId = intent.getStringExtra(EXTRA_PAIR_ID);
        String callId = intent.getStringExtra(EXTRA_CALL_ID);
        if (action == null) return;
        // Keep the web layer contract stable while allowing native diagnostics to distinguish FSI launches.
        if ("fullscreen".equals(action)) action = "show";
        intent.removeExtra(EXTRA_CALL_ACTION);
        intent.removeExtra(EXTRA_PAIR_ID);
        intent.removeExtra(EXTRA_CALL_ID);
        if ("answer".equals(action) || "decline".equals(action)) markCallHandled(activity, callId);
        if (Build.VERSION.SDK_INT >= 27) {
            // Let the incoming-call screen appear over the lock screen and wake the display.
            activity.setShowWhenLocked(true);
            activity.setTurnScreenOn(true);
        }
        if ("answer".equals(action)) stopRinging(activity);
        if (instance != null) instance.emitCallAction(action, pairId);
        else {
            pendingAction = action;
            pendingActionPairId = pairId;
        }
    }

    /** Notification tapped: tell the web layer which screen to open (retained until a listener attaches). */
    private void emitRoute(String route) {
        JSObject data = new JSObject();
        data.put("route", route);
        notifyListeners("openRoute", data, true);
    }

    private void emitCallAction(String action, String pairId) {
        JSObject data = new JSObject();
        data.put("action", action);
        if (pairId != null) data.put("pairId", pairId);
        notifyListeners("callAction", data, true);
    }

    static void notifyPipModeChanged(boolean inPip, boolean transitioning) {
        OnePairNativePlugin current = instance;
        if (current == null) return;
        JSObject data = new JSObject();
        data.put("inPip", inPip);
        data.put("transitioning", transitioning);
        current.notifyListeners("pipModeChanged", data);
    }

    private PendingIntent activityIntent(int req, String callAction) {
        return activityIntent(req, callAction, null, null);
    }

    private PendingIntent activityIntent(int req, String callAction, String route) {
        return activityIntent(req, callAction, route, null);
    }

    private PendingIntent activityIntent(int req, String callAction, String route, String pairId) {
        Context ctx = getContext();
        Intent i = new Intent(ctx, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (callAction != null) i.putExtra(EXTRA_CALL_ACTION, callAction);
        if (route != null) i.putExtra(EXTRA_ROUTE, route);
        if (pairId != null) i.putExtra(EXTRA_PAIR_ID, pairId);
        return PendingIntent.getActivity(ctx, req, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    @PluginMethod
    public void show(PluginCall call) {
        Context ctx = getContext();
        String body = call.getString("body", "");
        int id = call.getInt("id", (int) (System.currentTimeMillis() % 100000));
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CH_MESSAGES)
            .setSmallIcon(R.drawable.ic_stat_heart)
            .setColor(0xFFE8577E)
            .setContentTitle(call.getString("title", "OnePair"))
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(activityIntent(100 + id, null, call.getString("route")))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setGroup("onepair-messages");
        try {
            NotificationManagerCompat.from(ctx).notify(id, b.build());
            call.resolve();
        } catch (SecurityException e) {
            call.reject("Notification permission not granted");
        }
    }

    /** Active pair IDs are mirrored into private native storage so FCM can reject stale pair notifications before WebView startup. */
    static boolean isActivePair(Context ctx, String pairId) {
        if (ctx == null || pairId == null || pairId.isEmpty()) return false;
        SharedPreferences prefs = ctx.getSharedPreferences("onepair_fcm", Context.MODE_PRIVATE);
        Set<String> active = prefs.getStringSet("active_pair_ids", Collections.emptySet());
        return active != null && active.contains(pairId);
    }

    /** Persist privacy-safe FCM diagnostics; never store message payloads, pair secrets or device IDs. */
    static void recordFcmDiagnostic(Context ctx, String stream, String event) {
        if (ctx == null) return;
        String safeStream = stream == null ? "unknown" : stream.replaceAll("[^a-zA-Z0-9_]", "");
        if (safeStream.length() > 24) safeStream = safeStream.substring(0, 24);
        String safeEvent = event == null ? "unknown" : event.replaceAll("[^a-zA-Z0-9_:-]", "_");
        if (safeEvent.length() > 96) safeEvent = safeEvent.substring(0, 96);
        ctx.getSharedPreferences("onepair_fcm", Context.MODE_PRIVATE).edit()
            .putString("diag_" + safeStream + "_event", safeEvent)
            .putLong("diag_" + safeStream + "_at", System.currentTimeMillis())
            .apply();
    }

    /** Store the last call-correlated FCM event without retaining the push payload or secrets. */
    static void recordFcmCallDiagnostic(Context ctx, String callId, String event) {
        if (ctx == null) return;
        String safeId = callId == null ? "" : callId.replaceAll("[^A-Za-z0-9_-]", "");
        if (safeId.length() > 128) safeId = safeId.substring(0, 128);
        String safeEvent = event == null ? "unknown" : event.replaceAll("[^a-zA-Z0-9_:-]", "_");
        if (safeEvent.length() > 96) safeEvent = safeEvent.substring(0, 96);
        ctx.getSharedPreferences("onepair_fcm", Context.MODE_PRIVATE).edit()
            .putString("diag_call_id", safeId)
            .putString("diag_call_event", safeEvent)
            .putLong("diag_call_at", System.currentTimeMillis())
            .apply();
    }

    static boolean isCallHandled(Context ctx, String callId) {
        if (ctx == null || callId == null || callId.isEmpty()) return false;
        synchronized (HANDLED_CALL_LOCK) {
            SharedPreferences prefs = ctx.getSharedPreferences("onepair_fcm", Context.MODE_PRIVATE);
            long now = System.currentTimeMillis();
            Set<String> stored = prefs.getStringSet("handled_call_ids", Collections.emptySet());
            Set<String> fresh = new HashSet<>();
            boolean handled = false;
            for (String entry : stored) {
                int separator = entry.lastIndexOf(':');
                if (separator <= 0) continue;
                String id = entry.substring(0, separator);
                long at;
                try { at = Long.parseLong(entry.substring(separator + 1)); }
                catch (NumberFormatException ignored) { continue; }
                if (now - at > HANDLED_CALL_TTL_MS || at > now + 60_000L) continue;
                fresh.add(entry);
                if (callId.equals(id)) handled = true;
            }
            prefs.edit().putStringSet("handled_call_ids", fresh).apply();
            return handled;
        }
    }

    static void markCallHandled(Context ctx, String callId) {
        if (ctx == null || callId == null || !callId.matches("[A-Za-z0-9_-]{1,128}")) return;
        boolean cancelNotification = false;
        synchronized (HANDLED_CALL_LOCK) {
            SharedPreferences prefs = ctx.getSharedPreferences("onepair_fcm", Context.MODE_PRIVATE);
            long now = System.currentTimeMillis();
            Set<String> stored = prefs.getStringSet("handled_call_ids", Collections.emptySet());
            Set<String> fresh = new HashSet<>();
            for (String entry : stored) {
                int separator = entry.lastIndexOf(':');
                if (separator <= 0) continue;
                try {
                    long at = Long.parseLong(entry.substring(separator + 1));
                    if (now - at <= HANDLED_CALL_TTL_MS && at <= now + 60_000L) fresh.add(entry);
                } catch (NumberFormatException ignored) {
                }
            }
            fresh.add(callId + ":" + now);
            prefs.edit().putStringSet("handled_call_ids", fresh).apply();
            cancelNotification = callId.equals(prefs.getString("active_call_notification_id", ""));
            if (cancelNotification) prefs.edit().remove("active_call_notification_id").apply();
        }
        if (cancelNotification) NotificationManagerCompat.from(ctx).cancel(CALL_ID);
    }

    @PluginMethod
    public void markCallHandled(PluginCall call) {
        markCallHandled(getContext(), call.getString("callId", ""));
        call.resolve();
    }

    /** Shared by the Capacitor bridge and the background Firebase service. */
    static boolean showIncomingCall(Context ctx, String name, boolean video, String pairId) {
        return showIncomingCall(ctx, name, video, pairId, null);
    }

    static boolean showIncomingCall(Context ctx, String name, boolean video, String pairId, String callId) {
        return showIncomingCall(ctx, name, video, pairId, callId, false);
    }

    static boolean showIncomingCall(Context ctx, String name, boolean video, String pairId, String callId, boolean allowHandled) {
        if (ctx == null || pairId == null || pairId.isEmpty() || pairId.length() > 128) return false;
        createChannels(ctx);
        String safeName = name == null ? "Your pair" : name.replaceAll("[\\r\\n]", " ").trim();
        if (safeName.isEmpty()) safeName = "Your pair";
        if (safeName.length() > 80) safeName = safeName.substring(0, 80);

        Intent decline = new Intent(ACTION_DECLINE).setPackage(ctx.getPackageName());
        decline.putExtra(EXTRA_PAIR_ID, pairId);
        if (callId != null && !callId.isEmpty()) decline.putExtra(EXTRA_CALL_ID, callId);
        PendingIntent declinePi = PendingIntent.getBroadcast(ctx, 2, decline, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent ringing = callActivityIntent(ctx, 3, "show", pairId, callId);
        PendingIntent fullScreen = callActivityIntent(ctx, 5, "fullscreen", pairId, callId);

        Person caller = new Person.Builder().setName(safeName).setImportant(true).build();
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CH_CALLS)
            .setSmallIcon(R.drawable.ic_stat_heart)
            .setColor(0xFFE8577E)
            .setContentTitle(safeName)
            .setContentText(video ? "Incoming video call" : "Incoming voice call")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setTimeoutAfter(50_000)
            .setAutoCancel(false)
            .setContentIntent(ringing)
            .setFullScreenIntent(fullScreen, true)
            .setStyle(NotificationCompat.CallStyle.forIncomingCall(
                caller, declinePi, callActivityIntent(ctx, 4, "answer", pairId, callId)
            ).setIsVideo(video));
        try {
            Notification n = b.build();
            n.flags |= Notification.FLAG_INSISTENT;
            synchronized (HANDLED_CALL_LOCK) {
                // Serialize the final handled check with markCallHandled(): a late FCM
                // must not race a P2P ring/answer and resurrect a dismissed notification.
                if (!allowHandled && callId != null && isCallHandled(ctx, callId)) {
                    recordFcmDiagnostic(ctx, "notification", "suppressed_handled_call");
                    return false;
                }
                if (callId != null && !callId.isEmpty()) {
                    ctx.getSharedPreferences("onepair_fcm", Context.MODE_PRIVATE).edit()
                        .putString("active_call_notification_id", callId)
                        .apply();
                }
                // Keep the call notification independent from the foreground-service notification.
                NotificationManagerCompat.from(ctx).notify(CALL_ID, n);
            }
            recordFcmDiagnostic(ctx, "notification", "posted_standalone");
            return true;
        } catch (SecurityException error) {
            recordFcmDiagnostic(ctx, "notification", "failed_security_exception");
            return false;
        } catch (RuntimeException error) {
            recordFcmDiagnostic(ctx, "notification", "failed_" + error.getClass().getSimpleName());
            return false;
        }
    }

    private static PendingIntent callActivityIntent(Context ctx, int requestCode, String action, String pairId, String callId) {
        Intent intent = new Intent(ctx, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        intent.putExtra(EXTRA_CALL_ACTION, action);
        intent.putExtra(EXTRA_PAIR_ID, pairId);
        if (callId != null && !callId.isEmpty()) intent.putExtra(EXTRA_CALL_ID, callId);
        return PendingIntent.getActivity(ctx, requestCode, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    @PluginMethod
    public void showCall(PluginCall call) {
        String pairId = call.getString("pairId", "");
        if (pairId.isEmpty()) {
            call.reject("Missing pair ID for incoming call");
            return;
        }
        try {
            showIncomingCall(
                getContext(),
                call.getString("name", "Your pair"),
                Boolean.TRUE.equals(call.getBoolean("video", false)),
                pairId,
                call.getString("callId", ""),
                false
            );
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("Could not show incoming call notification", error);
        }
    }

    static void stopRinging(Context ctx) {
        // Cancel only the independent call notification; leave KeepAliveService's
        // foreground notification and its active call-media type untouched.
        NotificationManagerCompat.from(ctx).cancel(CALL_ID);
    }

    /** Chat is on screen: remove message notifications (keeps the service and call notifications). */
    @PluginMethod
    public void clearMessages(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = getContext().getSystemService(NotificationManager.class);
            for (android.service.notification.StatusBarNotification sbn : nm.getActiveNotifications()) {
                if (CH_MESSAGES.equals(sbn.getNotification().getChannelId())) nm.cancel(sbn.getTag(), sbn.getId());
            }
        }
        call.resolve();
    }

    /** Persist the current pair allowlist synchronously before topic subscription changes. */
    @PluginMethod
    public void setActivePairIds(PluginCall call) {
        String encoded = call.getString("pairIdsJson");
        if (encoded == null || encoded.length() > 16384) {
            call.reject("Invalid active pair list");
            return;
        }
        try {
            org.json.JSONArray values = new org.json.JSONArray(encoded);
            Set<String> active = new HashSet<>();
            for (int i = 0; i < values.length(); i++) {
                Object value = values.opt(i);
                if (!(value instanceof String)) {
                    call.reject("Invalid active pair ID");
                    return;
                }
                String id = (String) value;
                boolean invalid = id.isEmpty() || id.length() > 128;
                for (int j = 0; !invalid && j < id.length(); j++) {
                    char ch = id.charAt(j);
                    invalid = ch < 0x20 || ch == 0x7f;
                }
                if (invalid) {
                    call.reject("Invalid active pair ID");
                    return;
                }
                active.add(id);
            }
            SharedPreferences prefs = getContext().getSharedPreferences("onepair_fcm", Context.MODE_PRIVATE);
            if (!prefs.edit().putStringSet("active_pair_ids", active).commit()) {
                call.reject("Could not save active pair list");
                return;
            }
            recordFcmDiagnostic(getContext(), "topic", "active_pair_allowlist_saved_" + active.size());
            call.resolve();
        } catch (org.json.JSONException error) {
            call.reject("Invalid active pair list", error);
        }
    }

    @PluginMethod
    public void subscribeToTopic(PluginCall call) {
        String topic = call.getString("topic", "");
        if (!topic.matches("onepair_[0-9a-f]{64}")) {
            call.reject("Invalid OnePair FCM topic");
            return;
        }
        try {
            FirebaseMessaging.getInstance().subscribeToTopic(topic).addOnCompleteListener(task -> {
                if (task.isSuccessful()) {
                    recordFcmDiagnostic(getContext(), "topic", "subscribed");
                    call.resolve();
                } else {
                    recordFcmDiagnostic(getContext(), "topic", "subscribe_failed");
                    call.reject("Could not subscribe to OnePair call notifications");
                }
            });
        } catch (RuntimeException error) {
            call.reject("Firebase Messaging is not configured", error);
        }
    }

    @PluginMethod
    public void unsubscribeFromTopic(PluginCall call) {
        String topic = call.getString("topic", "");
        if (!topic.matches("onepair_[0-9a-f]{64}")) {
            call.reject("Invalid OnePair FCM topic");
            return;
        }
        try {
            FirebaseMessaging.getInstance().unsubscribeFromTopic(topic).addOnCompleteListener(task -> {
                if (task.isSuccessful()) call.resolve();
                else call.reject("Could not unsubscribe from OnePair call notifications");
            });
        } catch (RuntimeException error) {
            call.reject("Firebase Messaging is not configured", error);
        }
    }

    /** Returns local FCM delivery diagnostics without exposing push payloads or pairing secrets. */
    @PluginMethod
    public void fcmDiagnostics(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences("onepair_fcm", Context.MODE_PRIVATE);
        Set<String> active = prefs.getStringSet("active_pair_ids", Collections.emptySet());
        NotificationManager manager = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        NotificationChannel channel = Build.VERSION.SDK_INT >= 26 && manager != null
            ? manager.getNotificationChannel(CH_CALLS) : null;
        JSObject result = new JSObject();
        result.put("messageEvent", prefs.getString("diag_message_event", ""));
        result.put("messageAt", prefs.getLong("diag_message_at", 0L));
        result.put("topicEvent", prefs.getString("diag_topic_event", ""));
        result.put("topicAt", prefs.getLong("diag_topic_at", 0L));
        result.put("notificationEvent", prefs.getString("diag_notification_event", ""));
        result.put("notificationAt", prefs.getLong("diag_notification_at", 0L));
        result.put("callId", prefs.getString("diag_call_id", ""));
        result.put("callEvent", prefs.getString("diag_call_event", ""));
        result.put("callAt", prefs.getLong("diag_call_at", 0L));
        result.put("serviceEvent", prefs.getString("diag_service_event", ""));
        result.put("serviceAt", prefs.getLong("diag_service_at", 0L));
        result.put("activePairCount", active == null ? 0 : active.size());
        result.put("notificationsEnabled", NotificationManagerCompat.from(ctx).areNotificationsEnabled());
        result.put("callChannelImportance", channel == null ? -1 : channel.getImportance());
        result.put("keepAliveRunning", KeepAliveService.running);
        call.resolve(result);
    }

    @PluginMethod
    public void cancelCall(PluginCall call) {
        stopRinging(getContext());
        Activity a = getActivity();
        if (a != null && Build.VERSION.SDK_INT >= 27) {
            a.runOnUiThread(() -> {
                a.setShowWhenLocked(false);
                a.setTurnScreenOn(false);
            });
        }
        call.resolve();
    }

    /** Reports whether Android can present an incoming call as a full-screen heads-up surface. */
    @PluginMethod
    public void callAlertStatus(PluginCall call) {
        Context ctx = getContext();
        NotificationManager manager = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        boolean notificationsEnabled = NotificationManagerCompat.from(ctx).areNotificationsEnabled();
        boolean fullScreenAllowed = Build.VERSION.SDK_INT < 34
            || (manager != null && manager.canUseFullScreenIntent());
        int importance = NotificationManager.IMPORTANCE_HIGH;
        boolean channelEnabled = true;
        if (Build.VERSION.SDK_INT >= 26 && manager != null) {
            NotificationChannel channel = manager.getNotificationChannel(CH_CALLS);
            if (channel != null) {
                importance = channel.getImportance();
                channelEnabled = importance != NotificationManager.IMPORTANCE_NONE;
            }
        }
        boolean highPriority = importance >= NotificationManager.IMPORTANCE_HIGH;
        JSObject result = new JSObject();
        result.put("notificationsEnabled", notificationsEnabled);
        result.put("fullScreenIntentAllowed", fullScreenAllowed);
        result.put("callChannelEnabled", channelEnabled);
        result.put("callChannelHighPriority", highPriority);
        result.put("ready", notificationsEnabled && fullScreenAllowed && channelEnabled && highPriority);
        call.resolve(result);
    }

    /** Opens the exact Android settings page needed to restore incoming-call pop-ups. */
    @PluginMethod
    public void openCallAlertSettings(PluginCall call) {
        Context ctx = getContext();
        Intent intent;
        NotificationManager manager = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 34 && manager != null && !manager.canUseFullScreenIntent()) {
            intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
            intent.setData(Uri.parse("package:" + ctx.getPackageName()));
        } else if (Build.VERSION.SDK_INT >= 26) {
            intent = new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName())
                .putExtra(Settings.EXTRA_CHANNEL_ID, CH_CALLS);
        } else {
            intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra("app_package", ctx.getPackageName())
                .putExtra("app_uid", ctx.getApplicationInfo().uid);
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            ctx.startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not open incoming-call notification settings", error);
        }
    }

    @PluginMethod
    public void setPipState(PluginCall call) {
        Activity activity = getActivity();
        if (!(activity instanceof MainActivity)) {
            call.resolve();
            return;
        }

        boolean active = Boolean.TRUE.equals(call.getBoolean("active", false));
        double width = call.getDouble("width", 1.0);
        double height = call.getDouble("height", 1.0);
        double left = call.getDouble("left", 0.0);
        double top = call.getDouble("top", 0.0);
        double right = call.getDouble("right", 0.0);
        double bottom = call.getDouble("bottom", 0.0);
        double viewportWidth = call.getDouble("viewportWidth", 1.0);

        activity.runOnUiThread(() -> {
            try {
                ((MainActivity) activity).updatePipState(
                    active, width, height, left, top, right, bottom, viewportWidth
                );
                call.resolve();
            } catch (RuntimeException error) {
                call.reject("Could not update Android picture-in-picture state", error);
            }
        });
    }

    @PluginMethod
    public void setKeepAliveEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        boolean saved = getContext().getSharedPreferences("onepair_fcm", Context.MODE_PRIVATE)
            .edit()
            .putBoolean("keep_alive_enabled", enabled)
            .commit();
        if (!saved) {
            call.reject("Could not persist the background reachability setting");
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void startKeepAlive(PluginCall call) {
        boolean callAudio = Boolean.TRUE.equals(call.getBoolean("callAudio", false));
        boolean callVideo = Boolean.TRUE.equals(call.getBoolean("callVideo", false));
        boolean preserveCallMedia = Boolean.TRUE.equals(call.getBoolean("preserveCallMedia", false));
        Handler handler = new Handler(Looper.getMainLooper());
        final boolean[] settled = {false};
        Runnable timeout = () -> {
            if (settled[0]) return;
            settled[0] = true;
            call.reject("Timed out while starting the background connection service");
        };
        ResultReceiver receiver = new ResultReceiver(handler) {
            @Override
            protected void onReceiveResult(int resultCode, Bundle resultData) {
                if (settled[0]) return;
                settled[0] = true;
                handler.removeCallbacks(timeout);
                boolean serviceRunning = resultData != null && resultData.getBoolean("serviceRunning", false);
                boolean mediaReady = resultData != null && resultData.getBoolean("callMediaTypesReady", false);
                String error = resultData == null ? null : resultData.getString("lastStartError");
                if (!serviceRunning) {
                    call.reject("Android could not start the background connection service" + (error == null ? "" : ": " + error));
                } else if ((callAudio || callVideo) && !mediaReady) {
                    call.reject("Android could not activate the microphone/camera foreground-service types" + (error == null ? "" : ": " + error));
                } else {
                    call.resolve();
                }
            }
        };
        try {
            KeepAliveService.start(getContext(), callAudio, callVideo, preserveCallMedia, receiver);
            handler.postDelayed(timeout, 5000);
        } catch (Exception e) {
            if (!settled[0]) {
                settled[0] = true;
                handler.removeCallbacks(timeout);
                call.reject("Could not request the background connection service", e);
            }
        }
    }

    @PluginMethod
    public void stopKeepAlive(PluginCall call) {
        KeepAliveService.stop(getContext());
        call.resolve();
    }

    @PluginMethod
    public void batteryStatus(PluginCall call) {
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        JSObject r = new JSObject();
        r.put("unrestricted", pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName()));
        r.put("serviceRunning", KeepAliveService.running);
        r.put("callMediaTypesReady", KeepAliveService.callMediaTypesReady);
        r.put("lastStartError", KeepAliveService.lastStartError);
        call.resolve(r);
    }

    /** WebView ignores <a download> for blob: URLs, so let the user pick where to save via the system file picker. */
    @PluginMethod
    public void saveFile(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType(call.getString("mime", "application/octet-stream"));
        i.putExtra(Intent.EXTRA_TITLE, call.getString("name", "onepair-file"));
        startActivityForResult(call, i, "saveFileResult");
    }

    @ActivityCallback
    private void saveFileResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() != null ? result.getData().getData() : null;
        JSObject r = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) {
            r.put("saved", false);
            call.resolve(r);
            return;
        }
        new Thread(() -> {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
                if (out == null) throw new IOException("Cannot open " + uri);
                out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
                r.put("saved", true);
                call.resolve(r);
            } catch (Exception e) {
                call.reject("Could not save file: " + e.getMessage());
            }
        }).start();
    }

    private static final String IDENTITY_KEY_ALIAS = "onepair.identity.aes.v1";
    private static final String ANDROID_KEYSTORE = "AndroidKeyStore";

    private SecretKey getOrCreateIdentityKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance(ANDROID_KEYSTORE);
        keyStore.load(null);
        if (keyStore.containsAlias(IDENTITY_KEY_ALIAS)) {
            return ((KeyStore.SecretKeyEntry) keyStore.getEntry(IDENTITY_KEY_ALIAS, null)).getSecretKey();
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(
            IDENTITY_KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .setKeySize(256)
            .build());
        return generator.generateKey();
    }

    /** Encrypts identity JSON with a non-exportable Android Keystore AES-256-GCM key. */
    @PluginMethod
    public void encryptStorage(PluginCall call) {
        String plain = call.getString("plain");
        if (plain == null) {
            call.reject("Missing plaintext");
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateIdentityKey());
            byte[] encrypted = cipher.doFinal(plain.getBytes(StandardCharsets.UTF_8));
            byte[] iv = cipher.getIV();
            byte[] envelope = new byte[iv.length + encrypted.length];
            System.arraycopy(iv, 0, envelope, 0, iv.length);
            System.arraycopy(encrypted, 0, envelope, iv.length, encrypted.length);
            JSObject result = new JSObject();
            result.put("data", Base64.encodeToString(envelope, Base64.NO_WRAP));
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Could not encrypt local identity", e);
        }
    }

    /** Authenticates and decrypts an identity envelope; GCM rejects modified ciphertext. */
    @PluginMethod
    public void decryptStorage(PluginCall call) {
        String encoded = call.getString("data");
        if (encoded == null) {
            call.reject("Missing encrypted data");
            return;
        }
        try {
            byte[] envelope = Base64.decode(encoded, Base64.DEFAULT);
            if (envelope.length < 12 + 16) throw new IllegalArgumentException("Encrypted identity is truncated");
            byte[] iv = new byte[12];
            byte[] encrypted = new byte[envelope.length - iv.length];
            System.arraycopy(envelope, 0, iv, 0, iv.length);
            System.arraycopy(envelope, iv.length, encrypted, 0, encrypted.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateIdentityKey(), new GCMParameterSpec(128, iv));
            String plain = new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
            JSObject result = new JSObject();
            result.put("plain", plain);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Could not authenticate or decrypt local identity", e);
        }
    }

    @PluginMethod
    public void openBatteryOptimizationSettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open battery optimization settings", e);
        }
    }
}
