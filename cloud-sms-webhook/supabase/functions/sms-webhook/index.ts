// Supabase Edge Function: sms-webhook
// Receives SMS from SMS Forwarder app and parses Easypaisa/JazzCash messages

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey, x-client-info",
};

// ─── SMS Parsing ────────────────────────────────────────────

interface ParsedPayment {
  amount: number;
  sender_name: string;
  transaction_id: string;
  sms_timestamp: string | null;
}

function parseEasypaisaSMS(text: string): ParsedPayment | null {
  // Normalize whitespace
  const sms = text.replace(/\s+/g, " ").trim();

  // ── Pattern 1: Easypaisa received ──
  // "Dear Jane Doe , You have received Rs.1 in your Easypaisa account ***********0000 from JOHN SMITH PK**TESTBANK****0000 via Raast Payment on 01-01-2026 at 12:00:00. Trx ID: 00000000000"
  const easypaisaReceived =
    /You have received Rs\.?\s*([0-9,]+\.?\d*)\s.*?from\s+(.+?)\s+(?:PK|via|on\s+\d).*?on\s+(\d{2}-\d{2}-\d{4})\s+at\s+(\d{2}:\d{2}:\d{2}).*?Tr(?:x|ans(?:action)?)\s*ID[:\s]*(\d+)/i;

  let match = sms.match(easypaisaReceived);
  if (match) {
    const [, amountStr, sender, date, time, trxId] = match;
    // Convert DD-MM-YYYY to YYYY-MM-DD
    const [dd, mm, yyyy] = date.split("-");
    return {
      amount: parseFloat(amountStr.replace(/,/g, "")),
      sender_name: sender.trim(),
      transaction_id: trxId.trim(),
      sms_timestamp: `${yyyy}-${mm}-${dd}T${time}+05:00`,
    };
  }

  // ── Pattern 2: Easypaisa received (simpler format) ──
  // "You have received Rs.500 from 03001234567 in your Easypaisa account. Txn ID: 123456789"
  const easypaisaSimple =
    /You have received Rs\.?\s*([0-9,]+\.?\d*)\s+from\s+(.+?)\s+in\s+your.*?(?:Txn|Trx|Trans(?:action)?)\s*ID[:\s]*(\d+)/i;

  match = sms.match(easypaisaSimple);
  if (match) {
    const [, amountStr, sender, trxId] = match;
    return {
      amount: parseFloat(amountStr.replace(/,/g, "")),
      sender_name: sender.trim(),
      transaction_id: trxId.trim(),
      sms_timestamp: null,
    };
  }

  // ── Pattern 3: Easypaisa credit notification ──
  // "Rs.500 has been credited to your Easypaisa account..."
  const easypaisaCredit =
    /Rs\.?\s*([0-9,]+\.?\d*)\s+has been credited.*?(?:from\s+(.+?)\s+(?:via|on|$))?.*?(?:Tr(?:x|ans(?:action)?)\s*ID[:\s]*(\d+))?/i;

  match = sms.match(easypaisaCredit);
  if (match) {
    const [, amountStr, sender, trxId] = match;
    return {
      amount: parseFloat(amountStr.replace(/,/g, "")),
      sender_name: sender?.trim() || "Unknown",
      transaction_id: trxId?.trim() || `auto_${Date.now()}`,
      sms_timestamp: null,
    };
  }

  // ── Pattern 4: JazzCash sent confirmation (from sender's phone) ──
  // "Dear JOHN SMITH, an amount of Rs. 1 has been successfully sent to Jane Doe of IBAN No: ****0000 on 2026-01-01 at 12:00:00. TID:00000000000 via RAAST"
  const jazzcashSent =
    /an amount of Rs\.?\s*([0-9,]+\.?\d*)\s+has been successfully sent to\s+(.+?)\s+of.*?on\s+(\d{4}-\d{2}-\d{2})\s+at\s+(\d{2}:\d{2}:\d{2}).*?TID[:\s]*(\d+)/i;

  match = sms.match(jazzcashSent);
  if (match) {
    const [, amountStr, _recipient, date, time, tid] = match;
    // Extract sender name from "Dear NAME,"
    const senderMatch = sms.match(/Dear\s+(.+?)\s*,/i);
    return {
      amount: parseFloat(amountStr.replace(/,/g, "")),
      sender_name: senderMatch ? senderMatch[1].trim() : "Unknown",
      transaction_id: tid.trim(),
      sms_timestamp: `${date}T${time}+05:00`,
    };
  }

  // ── Pattern 5: Generic Rs. amount fallback ──
  const genericAmount = /Rs\.?\s*([0-9,]+\.?\d*)/i;
  const genericTrx = /(?:TID|Trx\s*ID|Txn\s*ID|Trans(?:action)?\s*ID)[:\s]*(\d+)/i;

  const amountMatch = sms.match(genericAmount);
  if (amountMatch) {
    const trxMatch = sms.match(genericTrx);
    // Try to extract sender name
    const fromMatch = sms.match(/from\s+([A-Z][A-Z\s]+?)(?:\s+PK|\s+via|\s+on|\s+\d)/i);
    const dearMatch = sms.match(/Dear\s+(.+?)\s*,/i);

    return {
      amount: parseFloat(amountMatch[1].replace(/,/g, "")),
      sender_name: fromMatch?.[1]?.trim() || dearMatch?.[1]?.trim() || "Unknown",
      transaction_id: trxMatch?.[1]?.trim() || `auto_${Date.now()}`,
      sms_timestamp: null,
    };
  }

  return null;
}

// ─── Main Handler ───────────────────────────────────────────

Deno.serve(async (req: Request) => {
  // Handle CORS preflight
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const body = await req.json();

    // SMS Forwarder sends different fields depending on config
    // Common fields: "message", "text", "body", "smsBody"
    const smsText =
      body.message || body.text || body.body || body.smsBody || body.msg || "";
    const senderNumber = body.from || body.sender || body.phoneNumber || body.number || "";

    if (!smsText) {
      return new Response(
        JSON.stringify({ error: "No SMS text found in request body" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    console.log("Received SMS:", smsText);

    // Parse the SMS
    const parsed = parseEasypaisaSMS(smsText);

    if (!parsed) {
      console.log("Could not parse SMS as payment notification");
      return new Response(
        JSON.stringify({
          status: "ignored",
          reason: "Not a recognized payment SMS",
        }),
        {
          status: 200,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    console.log("Parsed payment:", parsed);

    // Initialize Supabase client
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Check for duplicate transaction
    if (parsed.transaction_id && !parsed.transaction_id.startsWith("auto_")) {
      const { data: existing } = await supabase
        .from("payments")
        .select("id")
        .eq("transaction_id", parsed.transaction_id)
        .maybeSingle();

      if (existing) {
        return new Response(
          JSON.stringify({
            status: "duplicate",
            message: "Transaction already recorded",
          }),
          {
            status: 200,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          }
        );
      }
    }

    // Insert payment record
    const { data, error } = await supabase.from("payments").insert({
      amount: parsed.amount,
      sender_name: parsed.sender_name,
      transaction_id: parsed.transaction_id,
      sms_timestamp: parsed.sms_timestamp || new Date().toISOString(),
      status: "pending",
      raw_sms: smsText,
      sender_number: senderNumber,
    }).select().single();

    if (error) {
      console.error("Database insert error:", error);
      return new Response(
        JSON.stringify({ error: "Failed to save payment", details: error.message }),
        {
          status: 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    return new Response(
      JSON.stringify({
        status: "success",
        payment: {
          id: data.id,
          amount: parsed.amount,
          sender: parsed.sender_name,
          transaction_id: parsed.transaction_id,
        },
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    console.error("Webhook error:", err);
    return new Response(
      JSON.stringify({ error: "Internal server error", details: String(err) }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});
