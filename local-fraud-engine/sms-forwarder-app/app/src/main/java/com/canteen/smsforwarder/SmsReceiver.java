package com.canteen.smsforwarder;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.telephony.SmsMessage;
import android.util.Log;

/**
 * Receives ALL incoming SMS messages.
 * When an SMS arrives, it checks if forwarding is enabled,
 * then sends the SMS text to the webhook URL.
 */
public class SmsReceiver extends BroadcastReceiver {

    private static final String TAG = "SmsForwarder";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!"android.provider.Telephony.SMS_RECEIVED".equals(intent.getAction())) {
            return;
        }

        // Check if forwarding is enabled
        if (!MainActivity.isForwardingEnabled(context)) {
            Log.d(TAG, "Forwarding is disabled, ignoring SMS");
            return;
        }

        String webhookUrl = MainActivity.getWebhookUrl(context);
        if (webhookUrl.isEmpty()) {
            Log.d(TAG, "No webhook URL set");
            return;
        }

        // Extract SMS content
        Bundle bundle = intent.getExtras();
        if (bundle == null) return;

        Object[] pdus = (Object[]) bundle.get("pdus");
        if (pdus == null) return;

        String format = bundle.getString("format");

        StringBuilder fullMessage = new StringBuilder();
        String senderNumber = "";

        for (Object pdu : pdus) {
            SmsMessage sms;
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.M) {
                sms = SmsMessage.createFromPdu((byte[]) pdu, format);
            } else {
                sms = SmsMessage.createFromPdu((byte[]) pdu);
            }
            fullMessage.append(sms.getMessageBody());
            senderNumber = sms.getOriginatingAddress();
        }

        String messageText = fullMessage.toString();
        Log.d(TAG, "SMS from " + senderNumber + ": " + messageText);

        // Only forward payment-related SMS (Easypaisa/JazzCash)
        String lower = messageText.toLowerCase();
        boolean isPaymentSms = lower.contains("easypaisa")
            || lower.contains("jazzcash")
            || lower.contains("received rs")
            || lower.contains("amount of rs")
            || lower.contains("has been credited")
            || lower.contains("trx id")
            || lower.contains("tid:")
            || (lower.contains("rs.") && (lower.contains("from") || lower.contains("sent")));

        if (!isPaymentSms) {
            Log.d(TAG, "Not a payment SMS, skipping");
            MainActivity.log("⏭️ Skipped non-payment SMS from " + senderNumber);
            return;
        }

        MainActivity.log("📨 Payment SMS from " + senderNumber);
        forwardSms(context, senderNumber, messageText, webhookUrl);
    }

    /**
     * Send the SMS text to the webhook server via HTTP POST
     */
    public static void forwardSms(Context context, String sender, String message, String url) {
        new Thread(() -> {
            try {
                java.net.URL endpoint = new java.net.URL(url);
                java.net.HttpURLConnection conn = (java.net.HttpURLConnection) endpoint.openConnection();
                conn.setRequestMethod("POST");
                conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                conn.setDoOutput(true);
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(10000);

                // Build JSON payload
                String json = "{"
                    + "\"message\":" + jsonEscape(message) + ","
                    + "\"from\":" + jsonEscape(sender) + ","
                    + "\"timestamp\":" + jsonEscape(new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", java.util.Locale.US).format(new java.util.Date()))
                    + "}";

                // Send
                java.io.OutputStream os = conn.getOutputStream();
                os.write(json.getBytes("UTF-8"));
                os.flush();
                os.close();

                int responseCode = conn.getResponseCode();

                // Read response
                java.io.InputStream is = responseCode < 400 ? conn.getInputStream() : conn.getErrorStream();
                java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.InputStreamReader(is));
                StringBuilder response = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) {
                    response.append(line);
                }
                reader.close();
                conn.disconnect();

                if (responseCode >= 200 && responseCode < 300) {
                    Log.d(TAG, "✅ Forwarded! Response: " + response);
                    MainActivity.log("✅ Forwarded! Server: " + responseCode);
                } else {
                    Log.e(TAG, "❌ Server error " + responseCode + ": " + response);
                    MainActivity.log("❌ Server error: " + responseCode);
                }

            } catch (Exception e) {
                Log.e(TAG, "❌ Forward failed: " + e.getMessage());
                MainActivity.log("❌ Failed: " + e.getMessage());
            }
        }).start();
    }

    /**
     * Simple JSON string escaping
     */
    private static String jsonEscape(String s) {
        if (s == null) return "\"\"";
        return "\"" + s
            .replace("\\", "\\\\")
            .replace("\"", "\\\"")
            .replace("\n", "\\n")
            .replace("\r", "\\r")
            .replace("\t", "\\t")
            + "\"";
    }
}
