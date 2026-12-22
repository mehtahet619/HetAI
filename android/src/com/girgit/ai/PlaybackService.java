package com.girgit.ai;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Base64;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.concurrent.atomic.AtomicInteger;

/** One consent grant per session. No virtual display or microphone is opened. */
public final class PlaybackService extends Service {
    public interface Listener {
        void onStarted();
        void onAudio(String base64);
        void onStopped(String reason);
    }

    private static final String CHANNEL = "hetai_playback";
    private static final String STOP = "com.girgit.ai.STOP_PLAYBACK";
    private static final int RATE = 16000;
    private static final int CHUNK = RATE / 10;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    // The activity and service share a process. Only the main thread owns the
    // session and listener. The OS must never redeliver a used projection grant.
    private static int generation;
    private static Listener listener;
    private static PlaybackService active;
    private MediaProjection projection;
    private volatile AudioRecord recorder;

    public static void start(Context context, int resultCode, Intent data, Listener target) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            MAIN.post(() -> start(context, resultCode, data, target));
            return;
        }
        if (Build.VERSION.SDK_INT < 29) {
            target.onStopped("Playback capture requires Android 10 or later.");
            return;
        }
        if (resultCode != Activity.RESULT_OK || data == null) {
            target.onStopped("Playback capture was not approved.");
            return;
        }
        if (listener != null) {
            target.onStopped("Playback capture is already running.");
            return;
        }
        listener = target;
        Intent command = new Intent(context, PlaybackService.class)
                .putExtra("session", ++generation).putExtra("grant", data);
        try {
            context.startForegroundService(command);
        } catch (RuntimeException failure) {
            listener = null;
            target.onStopped("Cannot start playback capture. Open HetAI and try again.");
        }
    }

    public static void stop(Context context) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            MAIN.post(() -> stop(context));
        } else if (active != null) {
            active.finish("");
        } else if (listener != null) {
            Listener pending = listener;
            listener = null;
            context.stopService(new Intent(context, PlaybackService.class));
            pending.onStopped("");
        }
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent command, int flags, int startId) {
        if (command == null || listener == null || command.getIntExtra("session", 0) != generation) {
            if (active == null) stopSelfResult(startId);
            return START_NOT_STICKY;
        }
        if (STOP.equals(command.getAction())) {
            finish("");
            return START_NOT_STICKY;
        }
        if (active != null) return START_NOT_STICKY;
        active = this;
        try {
            // Android 14+ requires foreground promotion before getMediaProjection.
            startForeground(1, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
            Intent grant = command.getParcelableExtra("grant");
            projection = getSystemService(MediaProjectionManager.class)
                    .getMediaProjection(Activity.RESULT_OK, grant);
            if (projection == null) throw new SecurityException();
            projection.registerCallback(callback, MAIN);
            AudioPlaybackCaptureConfiguration capture =
                    new AudioPlaybackCaptureConfiguration.Builder(projection)
                            .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                            .addMatchingUsage(AudioAttributes.USAGE_GAME)
                            .build();
            AudioFormat format = new AudioFormat.Builder().setSampleRate(RATE)
                    .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build();
            int minimum = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT);
            recorder = new AudioRecord.Builder().setAudioPlaybackCaptureConfig(capture)
                    .setAudioFormat(format).setBufferSizeInBytes(Math.max(minimum, CHUNK * 4)).build();
            recorder.startRecording();
            if (recorder.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
                throw new IllegalStateException();
            }
            AudioRecord source = recorder;
            new Thread(() -> read(source), "HetAI playback").start();
            listener.onStarted();
        } catch (SecurityException denied) {
            finish("Playback permission was denied or expired. Allow capture to try again.");
        } catch (RuntimeException failure) {
            finish("Could not start playback capture on this device.");
        }
        return START_NOT_STICKY;
    }

    private Notification notification() {
        getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, "Playback capture", NotificationManager.IMPORTANCE_LOW));
        Intent stop = new Intent(this, PlaybackService.class).setAction(STOP).putExtra("session", generation);
        PendingIntent action = PendingIntent.getService(this, generation, stop, PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_media_play)
                .setContentTitle("HetAI is listening to playback")
                .setContentText("Capturing eligible media and game audio for transcription.")
                .setOngoing(true)
                .addAction(new Notification.Action.Builder(null, "Stop", action).build())
                .build();
    }

    private void read(AudioRecord source) {
        short[] samples = new short[CHUNK];
        ByteBuffer pcm = ByteBuffer.allocate(CHUNK * 2).order(ByteOrder.LITTLE_ENDIAN);
        AtomicInteger queued = new AtomicInteger();
        try {
            while (recorder == source) {
                int count = source.read(samples, 0, CHUNK, AudioRecord.READ_BLOCKING);
                if (count <= 0 || queued.incrementAndGet() > 10) break;
                pcm.asShortBuffer().put(samples, 0, count);
                String encoded = Base64.encodeToString(pcm.array(), 0, count * 2, Base64.NO_WRAP);
                MAIN.post(() -> {
                    queued.decrementAndGet();
                    if (recorder == source) listener.onAudio(encoded);
                });
            }
        } catch (IllegalStateException stopped) {
            // Android may revoke the projection during a blocking read.
        }
        MAIN.post(() -> {
            if (recorder == source) finish("Playback capture was interrupted. Tap Resume to retry.");
        });
    }

    private final MediaProjection.Callback callback = new MediaProjection.Callback() {
        @Override public void onStop() {
            if (active == PlaybackService.this) finish("");
        }
    };

    private void finish(String reason) {
        if (active != this) return;
        active = null;
        Listener target = listener;
        listener = null;
        AudioRecord source = recorder;
        recorder = null;
        if (source != null) {
            try { source.stop(); } catch (IllegalStateException ignored) {}
            source.release();
        }
        if (projection != null) {
            projection.unregisterCallback(callback);
            projection.stop();
            projection = null;
        }
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
        target.onStopped(reason);
    }

    @Override public void onDestroy() {
        finish("");
        super.onDestroy();
    }
}
