package app.onepair.p2p;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.ResultReceiver;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

/**
 * Foreground service that keeps the app process alive (and un-frozen) while it's in the background,
 * so the peer-to-peer connection stays up and messages/calls arrive without any server or push service.
 * During a call it also holds the microphone/camera types so audio keeps flowing if the user leaves the app.
 */
public class KeepAliveService extends Service {
    static final String CHANNEL = "connection";
    static final int ID = 4242;
    static final int CLOSED_ID = 4243;
    static final String EXTRA_CALL_AUDIO = "callAudio";
    static final String EXTRA_CALL_VIDEO = "callVideo";
    static final String EXTRA_START_RESULT_RECEIVER = "startResultReceiver";
    static final String EXTRA_PRESERVE_CALL_MEDIA = "preserveCallMedia";

    static volatile boolean running = false;
    /** True when call-media foreground-service requirements are satisfied for the current Android version. */
    static volatile boolean callMediaTypesReady = false;
    private static volatile boolean callAudioActive = false;
    private static volatile boolean callVideoActive = false;
    /** Last foreground promotion error, retained for diagnostics until the next successful promotion. */
    static volatile String lastStartError = null;
    private static volatile KeepAliveService instance;
    private int activeForegroundType;

    public static void start(Context ctx, boolean callAudio, boolean callVideo, boolean preserveCallMedia, ResultReceiver resultReceiver) {
        Intent i = new Intent(ctx, KeepAliveService.class);
        i.putExtra(EXTRA_CALL_AUDIO, callAudio);
        i.putExtra(EXTRA_CALL_VIDEO, callVideo);
        i.putExtra(EXTRA_PRESERVE_CALL_MEDIA, preserveCallMedia);
        i.putExtra(EXTRA_START_RESULT_RECEIVER, resultReceiver);
        ContextCompat.startForegroundService(ctx, i);
    }

    public static void stop(Context ctx) {
        ctx.stopService(new Intent(ctx, KeepAliveService.class));
    }

    static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, "Background connection", NotificationManager.IMPORTANCE_MIN);
        ch.setDescription("Keeps OnePair reachable so messages and calls arrive while the app is in the background");
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    private PendingIntent openApp() {
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        if (launch != null) launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, 1, launch, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static boolean lastAudio = false;

    /** Replace the service notification with a ringing CallStyle one (stays on screen, Answer/Decline buttons). */
    static boolean showRinging(Context ctx, Notification ringing) {
        KeepAliveService service = instance;
        if (!running || service == null) return false;
        return service.updateForegroundNotification(ringing);
    }

    /** Put the normal "reachable" notification back after ringing ends. */
    static void stopRinging(Context ctx) {
        if (!running) return;
        Notification idle = buildIdle(ctx, lastAudio);
        KeepAliveService service = instance;
        if (service != null && service.updateForegroundNotification(idle)) return;
        try {
            NotificationManagerCompat.from(ctx).notify(ID, idle);
        } catch (SecurityException ignored) {
        }
    }

    /**
     * Replace the actual foreground-service notification, rather than only posting a
     * same-ID notification. This keeps Android's CallStyle/full-screen incoming-call
     * presentation attached to the running foreground service.
     */
    private boolean updateForegroundNotification(Notification notification) {
        try {
            ServiceCompat.startForeground(this, ID, notification, activeForegroundType);
            return true;
        } catch (Exception error) {
            lastStartError = describeError(error);
            return false;
        }
    }

    static Notification buildIdle(Context ctx, boolean audio) {
        ensureChannel(ctx);
        Intent launch = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (launch != null) launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent open = PendingIntent.getActivity(ctx, 1, launch, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_heart)
            .setColor(0xFFE8577E)
            .setContentTitle(audio ? "OnePair call in progress" : "OnePair is reachable")
            .setContentText(audio ? "Tap to return to your call" : "Listening for messages and calls from your pair")
            .setOngoing(true)
            .setSilent(true)
            .setShowWhen(false)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(open)
            .build();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        OnePairNativePlugin.recordFcmDiagnostic(this, "service", "service_created");
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        OnePairNativePlugin.recordFcmDiagnostic(this, "service", "service_start_requested");
        ensureChannel(this);
        boolean requestedAudio = intent != null && intent.getBooleanExtra(EXTRA_CALL_AUDIO, false);
        boolean requestedVideo = intent != null && intent.getBooleanExtra(EXTRA_CALL_VIDEO, false);
        boolean preserveCallMedia = intent != null && intent.getBooleanExtra(EXTRA_PRESERVE_CALL_MEDIA, false);
        boolean audio = requestedAudio || (preserveCallMedia && callAudioActive);
        boolean video = requestedVideo || (preserveCallMedia && callVideoActive);
        callAudioActive = audio;
        callVideoActive = video;
        lastAudio = audio;

        Notification n = buildIdle(this, audio);

        int type = 0;
        if (Build.VERSION.SDK_INT >= 34) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING;
        else if (Build.VERSION.SDK_INT >= 29) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC;
        if (Build.VERSION.SDK_INT >= 30) {
            if (audio) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            if (video) type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
        }
        boolean callMediaRequested = Build.VERSION.SDK_INT >= 30 && (audio || video);
        try {
            activeForegroundType = type;
            ServiceCompat.startForeground(this, ID, n, type);
            running = true;
            callMediaTypesReady = !callMediaRequested
                || ((!audio || (type & ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE) != 0)
                && (!video || (type & ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA) != 0));
            lastStartError = null;
            OnePairNativePlugin.recordFcmDiagnostic(this, "service", "service_foreground_started");
        } catch (Exception e) {
            // Keep basic reachability where possible, but do not report call media types as active.
            callMediaTypesReady = false;
            lastStartError = describeError(e);
            OnePairNativePlugin.recordFcmDiagnostic(this, "service", "service_foreground_start_failed");
            try {
                activeForegroundType = Build.VERSION.SDK_INT >= 34 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING : 0;
                ServiceCompat.startForeground(this, ID, n, activeForegroundType);
                running = true;
                OnePairNativePlugin.recordFcmDiagnostic(this, "service", "service_fallback_foreground_started");
            } catch (Exception fallbackError) {
                lastStartError = lastStartError + "; fallback failed: " + describeError(fallbackError);
                running = false;
                OnePairNativePlugin.recordFcmDiagnostic(this, "service", "service_fallback_start_failed");
                stopSelf();
            }
        }
        reportStartResult(intent);
        return START_STICKY;
    }

    private void reportStartResult(Intent intent) {
        if (intent == null) return;
        ResultReceiver receiver;
        if (Build.VERSION.SDK_INT >= 33) {
            receiver = intent.getParcelableExtra(EXTRA_START_RESULT_RECEIVER, ResultReceiver.class);
        } else {
            receiver = (ResultReceiver) intent.getParcelableExtra(EXTRA_START_RESULT_RECEIVER);
        }
        if (receiver == null) return;
        Bundle result = new Bundle();
        result.putBoolean("serviceRunning", running);
        result.putBoolean("callMediaTypesReady", callMediaTypesReady);
        result.putString("lastStartError", lastStartError);
        receiver.send(running ? 1 : 0, result);
    }

    private static String describeError(Exception error) {
        String message = error.getMessage();
        return error.getClass().getSimpleName() + (message == null || message.isEmpty() ? "" : ": " + message);
    }

    /**
     * The Activity task was swiped from Recents. Keep this foreground service running:
     * FCM can still post a standalone incoming-call notification, and keeping the
     * service alive lets it promote that notification to the foreground CallStyle.
     * Android/OEM policy may still stop the process, so FCM remains the independent
     * wake-up path and this callback must never claim that delivery is guaranteed.
     */
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        boolean keepAliveEnabled = getSharedPreferences("onepair_fcm", MODE_PRIVATE)
            .getBoolean("keep_alive_enabled", true);
        if (!keepAliveEnabled) {
            OnePairNativePlugin.recordFcmDiagnostic(this, "service", "service_task_removed_keepalive_disabled");
            stopSelf();
            super.onTaskRemoved(rootIntent);
            return;
        }

        // The user opted in: preserve the current service and call-media foreground type.
        OnePairNativePlugin.recordFcmDiagnostic(this, "service", "service_task_removed_keepalive_enabled");
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        OnePairNativePlugin.recordFcmDiagnostic(this, "service", "service_destroyed");
        if (instance == this) instance = null;
        running = false;
        callMediaTypesReady = false;
        callAudioActive = false;
        callVideoActive = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
