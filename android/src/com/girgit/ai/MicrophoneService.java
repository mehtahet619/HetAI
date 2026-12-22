package com.girgit.ai;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Base64;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.concurrent.atomic.AtomicInteger;

/** Captures microphone input only; no playback, display, or screen capture APIs are used. */
public final class MicrophoneService extends Service {
    public interface Listener {
        void onStarted();
        void onAudio(String base64);
        void onStopped(String reason);
    }

    private static final String CHANNEL = "hetai_microphone";
    private static final String STOP = "com.girgit.ai.STOP_MICROPHONE";
    private static final int RATE = 16000;
    private static final int CHUNK = RATE / 10;
    private static final Handler MAIN = new Handler(Looper.getMainLooper());

    private static int generation;
    private static Listener listener;
    private static MicrophoneService active;
    private volatile AudioRecord recorder;

    public static void start(Context context, Listener target) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            MAIN.post(() -> start(context, target));
            return;
        }
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            target.onStopped("Android requires microphone permission to listen.");
            return;
        }
        if (listener != null) {
            target.onStopped("Microphone capture is already running.");
            return;
        }
        listener = target;
        Intent command = new Intent(context, MicrophoneService.class)
                .putExtra("session", ++generation);
        try {
            context.startForegroundService(command);
        } catch (SecurityException | IllegalStateException failure) {
            listener = null;
            target.onStopped("Cannot start microphone capture. Open HetAI and try again.");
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
            context.stopService(new Intent(context, MicrophoneService.class));
            pending.onStopped("");
        }
    }

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent command, int flags, int startId) {
        if (command == null || listener == null
                || command.getIntExtra("session", 0) != generation) {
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
            Notification notification = notification();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                startForeground(1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            } else {
                startForeground(1, notification);
            }
            AudioFormat format = new AudioFormat.Builder().setSampleRate(RATE)
                    .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build();
            int minimum = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT);
            if (minimum <= 0) throw new IllegalStateException("Unsupported microphone format");
            recorder = new AudioRecord.Builder().setAudioSource(MediaRecorder.AudioSource.MIC)
                    .setAudioFormat(format).setBufferSizeInBytes(Math.max(minimum, CHUNK * 4)).build();
            if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                throw new IllegalStateException("Microphone initialization failed");
            }
            recorder.startRecording();
            if (recorder.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
                throw new IllegalStateException("Microphone did not start");
            }
            AudioRecord source = recorder;
            new Thread(() -> read(source), "HetAI microphone").start();
            listener.onStarted();
        } catch (SecurityException denied) {
            finish("Microphone permission was denied or revoked.");
        } catch (IllegalStateException failure) {
            finish("Could not start microphone capture on this device.");
        }
        return START_NOT_STICKY;
    }

    private Notification notification() {
        getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, "Microphone capture", NotificationManager.IMPORTANCE_LOW));
        Intent stop = new Intent(this, MicrophoneService.class).setAction(STOP)
                .putExtra("session", generation);
        PendingIntent action = PendingIntent.getService(this, generation, stop, PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setContentTitle("HetAI microphone is active")
                .setContentText("Microphone audio is being streamed for transcription.")
                .setOngoing(true)
                .addAction(new Notification.Action.Builder(null, "Stop", action).build())
                .build();
    }

    private void read(AudioRecord source) {
        short[] samples = new short[CHUNK];
        ByteBuffer pcm = ByteBuffer.allocate(CHUNK * 2).order(ByteOrder.LITTLE_ENDIAN);
        AtomicInteger queued = new AtomicInteger();
        String stopReason = "Microphone capture was interrupted. Tap Resume to try again.";
        try {
            while (recorder == source) {
                int count = source.read(samples, 0, CHUNK, AudioRecord.READ_BLOCKING);
                if (count <= 0) break;
                if (queued.incrementAndGet() > 10) {
                    queued.decrementAndGet();
                    stopReason = "Audio processing fell behind. Tap Resume to try again.";
                    break;
                }
                pcm.asShortBuffer().put(samples, 0, count);
                String encoded = Base64.encodeToString(pcm.array(), 0, count * 2, Base64.NO_WRAP);
                MAIN.post(() -> {
                    queued.decrementAndGet();
                    if (recorder == source && listener != null) listener.onAudio(encoded);
                });
            }
        } catch (IllegalStateException stopped) {
            stopReason = "Microphone capture was interrupted. Tap Resume to try again.";
        }
        String reason = stopReason;
        MAIN.post(() -> {
            if (recorder == source) finish(reason);
        });
    }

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
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
        if (target != null) target.onStopped(reason);
    }

    @Override public void onDestroy() {
        finish("");
        super.onDestroy();
    }
}
