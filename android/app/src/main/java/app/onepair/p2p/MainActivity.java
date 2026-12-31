package app.onepair.p2p;

import android.app.PictureInPictureParams;
import android.app.PictureInPictureUiState;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;
import android.view.View;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final float MIN_PIP_ASPECT_RATIO = 0.42f;
    private static final float MAX_PIP_ASPECT_RATIO = 2.38f;

    private boolean pipReady = false;
    private PictureInPictureParams pipParams;

    private boolean isIncomingCallIntent(Intent intent) {
        if (intent == null) return false;
        String action = intent.getStringExtra(OnePairNativePlugin.EXTRA_CALL_ACTION);
        return "show".equals(action) || "fullscreen".equals(action) || "answer".equals(action);
    }

    /** Record that the call notification's Activity PendingIntent actually opened this Activity. */
    private void recordIncomingCallActivity(Intent intent) {
        if (!isIncomingCallIntent(intent)) return;
        String callId = intent.getStringExtra(OnePairNativePlugin.EXTRA_CALL_ID);
        if (callId == null || callId.isEmpty()) return;
        String action = intent.getStringExtra(OnePairNativePlugin.EXTRA_CALL_ACTION);
        String event = "fullscreen".equals(action)
            ? "full_screen_intent_opened"
            : "notification_activity_opened_" + ("answer".equals(action) ? "answer" : "show");
        OnePairNativePlugin.recordFcmCallDiagnostic(this, callId, event);
    }

    /**
     * Apply lock-screen visibility before Capacitor creates and draws the WebView.
     * A full-screen incoming-call PendingIntent must not first render behind the keyguard.
     */
    private void prepareIncomingCallWindow(Intent intent) {
        if (!isIncomingCallIntent(intent)) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(
                android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                    | android.view.WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                    | android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            );
        }
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        prepareIncomingCallWindow(getIntent());
        registerPlugin(OnePairNativePlugin.class);
        super.onCreate(savedInstanceState);
        recordIncomingCallActivity(getIntent());
        OnePairNativePlugin.handleIntent(this, getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        prepareIncomingCallWindow(intent);
        super.onNewIntent(intent);
        recordIncomingCallActivity(intent);
        OnePairNativePlugin.handleIntent(this, intent);
    }

    private boolean supportsPictureInPicture() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    /**
     * Receives geometry for the existing remote-video element (or the call avatar when
     * the call is audio-only). The PiP window continues showing the same WebView content;
     * no second camera capture, MediaStream, or WebRTC connection is created.
     *
     * Coordinates originate in CSS pixels and are scaled to the WebView's physical pixels
     * before being passed to Android as a source rectangle hint.
     */
    public void updatePipState(
        boolean active,
        double width,
        double height,
        double left,
        double top,
        double right,
        double bottom,
        double viewportWidth
    ) {
        if (!supportsPictureInPicture() || isFinishing()) {
            pipReady = false;
            return;
        }

        pipReady = active;
        double safeWidth = Double.isFinite(width) && width > 0 ? width : 1;
        double safeHeight = Double.isFinite(height) && height > 0 ? height : 1;
        double rawRatio = safeWidth / safeHeight;
        float ratio = (float) Math.max(MIN_PIP_ASPECT_RATIO, Math.min(MAX_PIP_ASPECT_RATIO, rawRatio));

        PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
            .setAspectRatio(new Rational(Math.max(1, Math.round(ratio * 1000f)), 1000));

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(pipReady);
            builder.setSeamlessResizeEnabled(false);
        }

        if (pipReady && Double.isFinite(viewportWidth) && viewportWidth > 0) {
            try {
                WebView webView = getBridge() == null ? null : getBridge().getWebView();
                View decor = getWindow().getDecorView();
                if (webView != null && webView.getWidth() > 0) {
                    double scale = webView.getWidth() / viewportWidth;
                    Rect source = new Rect(
                        (int) Math.round(left * scale),
                        (int) Math.round(top * scale),
                        (int) Math.round(right * scale),
                        (int) Math.round(bottom * scale)
                    );
                    source.offset(webView.getLeft(), webView.getTop());
                    Rect windowBounds = new Rect(0, 0, decor.getWidth(), decor.getHeight());
                    if (!source.isEmpty() && source.intersect(windowBounds)) {
                        builder.setSourceRectHint(source);
                    }
                }
            } catch (RuntimeException ignored) {
                // PiP can still work without an animation source rectangle hint.
            }
        }

        try {
            pipParams = builder.build();
            setPictureInPictureParams(pipParams);
        } catch (RuntimeException ignored) {
            pipReady = false;
        }

        // If the call ended while the activity was in PiP, dismiss the floating window
        // without pulling OnePair back over the app the user had opened.
        if (!pipReady && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && isInPictureInPictureMode()) {
            moveTaskToBack(true);
        }
    }

    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        // Android 8–11 do not support auto-enter PiP; enter when Home/app-switch is requested.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && Build.VERSION.SDK_INT < Build.VERSION_CODES.S
            && pipReady
            && pipParams != null
            && !isInPictureInPictureMode()) {
            try {
                enterPictureInPictureMode(pipParams);
            } catch (RuntimeException ignored) {
                // PiP may be disabled by the user or unavailable on this device.
            }
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean inPip, Configuration newConfig) {
        super.onPictureInPictureModeChanged(inPip, newConfig);
        OnePairNativePlugin.notifyPipModeChanged(inPip, false);
    }

    @Override
    public void onPictureInPictureUiStateChanged(PictureInPictureUiState pipState) {
        super.onPictureInPictureUiStateChanged(pipState);
        if (Build.VERSION.SDK_INT >= 35 && pipState.isTransitioningToPip()) {
            // Prepare the compact WebView layout before Android captures the PiP surface.
            OnePairNativePlugin.notifyPipModeChanged(false, true);
        }
    }
}
