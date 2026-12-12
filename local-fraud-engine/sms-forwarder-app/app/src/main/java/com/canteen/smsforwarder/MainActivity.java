package com.canteen.smsforwarder;

import android.Manifest;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class MainActivity extends AppCompatActivity {

    private static final int PERMISSION_REQUEST_CODE = 100;
    private static final String PREFS_NAME = "SmsForwarderPrefs";
    private static final String KEY_WEBHOOK_URL = "webhook_url";
    private static final String KEY_ENABLED = "forwarding_enabled";

    private EditText urlInput;
    private Button toggleButton;
    private Button testButton;
    private TextView statusText;
    private TextView logView;
    private ScrollView logScroll;

    private boolean isEnabled = false;
    private SharedPreferences prefs;

    // Static log so SmsReceiver can also add to it
    private static StringBuilder logBuffer = new StringBuilder();
    private static MainActivity instance;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        instance = this;

        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);

        // Find views
        urlInput = findViewById(R.id.urlInput);
        toggleButton = findViewById(R.id.toggleButton);
        testButton = findViewById(R.id.testButton);
        statusText = findViewById(R.id.statusText);
        logView = findViewById(R.id.logView);
        logScroll = findViewById(R.id.logScroll);

        // Load saved URL
        String savedUrl = prefs.getString(KEY_WEBHOOK_URL, "");
        urlInput.setText(savedUrl);
        isEnabled = prefs.getBoolean(KEY_ENABLED, false);

        updateUI();

        // Request permissions
        requestSmsPermissions();

        // Toggle button
        toggleButton.setOnClickListener(v -> {
            String url = urlInput.getText().toString().trim();
            if (url.isEmpty()) {
                Toast.makeText(this, "Enter your server URL first!", Toast.LENGTH_SHORT).show();
                return;
            }

            if (!url.startsWith("http://") && !url.startsWith("https://")) {
                url = "http://" + url;
                urlInput.setText(url);
            }

            isEnabled = !isEnabled;

            // Save
            prefs.edit()
                .putString(KEY_WEBHOOK_URL, url)
                .putBoolean(KEY_ENABLED, isEnabled)
                .apply();

            if (isEnabled) {
                startForwarderService();
                addLog("✅ Forwarding STARTED → " + url);
            } else {
                stopForwarderService();
                addLog("🛑 Forwarding STOPPED");
            }

            updateUI();
        });

        // Test button
        testButton.setOnClickListener(v -> {
            String url = prefs.getString(KEY_WEBHOOK_URL, "");
            if (url.isEmpty()) {
                Toast.makeText(this, "Set a URL first!", Toast.LENGTH_SHORT).show();
                return;
            }
            addLog("🧪 Sending test SMS...");

            // Send a test SMS to the webhook
            String testSms = "Dear Test User , You have received Rs.100 in your Easypaisa account ***********0000 from TEST STUDENT PK**TEST****1234 via Raast Payment on "
                + new SimpleDateFormat("dd-MM-yyyy", Locale.US).format(new Date())
                + " at "
                + new SimpleDateFormat("HH:mm:ss", Locale.US).format(new Date())
                + ". Trx ID: " + System.currentTimeMillis();

            SmsReceiver.forwardSms(this, "easypaisa", testSms, url);
        });

        // If was enabled, restart service
        if (isEnabled) {
            startForwarderService();
        }

        // Show initial log
        if (logBuffer.length() == 0) {
            addLog("📱 SMS Forwarder ready");
            addLog("ℹ️  Enter your server URL and tap START");
        }
    }

    private void requestSmsPermissions() {
        String[] permissions = {
            Manifest.permission.RECEIVE_SMS,
            Manifest.permission.READ_SMS,
        };

        boolean needPermission = false;
        for (String p : permissions) {
            if (ContextCompat.checkSelfPermission(this, p) != PackageManager.PERMISSION_GRANTED) {
                needPermission = true;
                break;
            }
        }

        if (needPermission) {
            ActivityCompat.requestPermissions(this, permissions, PERMISSION_REQUEST_CODE);
        }

        // Also request notification permission for Android 13+
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(this,
                    new String[]{Manifest.permission.POST_NOTIFICATIONS}, 101);
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == PERMISSION_REQUEST_CODE) {
            boolean allGranted = true;
            for (int result : grantResults) {
                if (result != PackageManager.PERMISSION_GRANTED) {
                    allGranted = false;
                    break;
                }
            }
            if (allGranted) {
                addLog("✅ SMS permissions granted");
            } else {
                addLog("❌ SMS permissions DENIED — app won't work!");
                Toast.makeText(this, "SMS permission is required!", Toast.LENGTH_LONG).show();
            }
        }
    }

    private void startForwarderService() {
        Intent intent = new Intent(this, ForwarderService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(intent);
        } else {
            startService(intent);
        }
    }

    private void stopForwarderService() {
        stopService(new Intent(this, ForwarderService.class));
    }

    private void updateUI() {
        if (isEnabled) {
            toggleButton.setText("🛑  STOP FORWARDING");
            toggleButton.setBackgroundColor(0xFFEF4444);
            statusText.setText("● ACTIVE — Forwarding SMS to server");
            statusText.setTextColor(0xFF22C55E);
            urlInput.setEnabled(false);
        } else {
            toggleButton.setText("▶  START FORWARDING");
            toggleButton.setBackgroundColor(0xFF22C55E);
            statusText.setText("● INACTIVE — Tap START to begin");
            statusText.setTextColor(0xFF94A3B8);
            urlInput.setEnabled(true);
        }
    }

    public void addLog(String message) {
        String timestamp = new SimpleDateFormat("HH:mm:ss", Locale.US).format(new Date());
        String line = timestamp + "  " + message + "\n";
        logBuffer.append(line);

        // Keep log manageable (last 50 lines)
        String[] lines = logBuffer.toString().split("\n");
        if (lines.length > 50) {
            logBuffer = new StringBuilder();
            for (int i = lines.length - 50; i < lines.length; i++) {
                logBuffer.append(lines[i]).append("\n");
            }
        }

        runOnUiThread(() -> {
            logView.setText(logBuffer.toString());
            logScroll.post(() -> logScroll.fullScroll(View.FOCUS_DOWN));
        });
    }

    // Static method so SmsReceiver can add logs
    public static void log(String message) {
        if (instance != null) {
            instance.addLog(message);
        }
    }

    public static String getWebhookUrl(android.content.Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        return prefs.getString(KEY_WEBHOOK_URL, "");
    }

    public static boolean isForwardingEnabled(android.content.Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        return prefs.getBoolean(KEY_ENABLED, false);
    }
}
