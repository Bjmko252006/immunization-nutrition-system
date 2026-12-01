const express = require('express');
const mongoose = require('mongoose');
const ImmunizationRecord = require('../models/ImmunizationRecord');
const SmsLog = require('../models/SmsLog');
const { protect, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(protect, requireRole('BHW'));

const DAY = 24 * 60 * 60 * 1000;
const TEXTBEE_URL = 'https://api.textbee.dev/api/v1/gateway/send-sms';

function messageFor(record) {
  return `Reminder: ${record.child_id.child_name} is overdue for ${record.vaccine_name} dose ${record.dose_number}. Please contact your BHW.`.slice(
    0,
    160
  );
}

function gatewayMessageId(responseBody) {
  const data = responseBody && responseBody.data;
  const id =
    (data && (data.messageId || data._id)) ||
    (responseBody && (responseBody.messageId || responseBody._id));
  return typeof id === 'string' ? id : undefined;
}

router.post('/send-defaulter-alerts', async (req, res) => {
  try {
    const { record_id, record_ids } = req.body || {};
    let requestedIds;
    if (typeof record_id === 'string' && record_ids === undefined) {
      requestedIds = [record_id];
    } else if (record_id === undefined && Array.isArray(record_ids) && record_ids.length > 0) {
      requestedIds = record_ids;
    } else {
      return res.status(400).json({ message: 'Provide record_id or a non-empty record_ids array' });
    }

    if (
      requestedIds.some((id) => typeof id !== 'string' || !mongoose.isValidObjectId(id))
    ) {
      return res.status(400).json({ message: 'One or more record ids are invalid' });
    }

    const ids = [...new Set(requestedIds)];
    const today = new Date(Math.floor(Date.now() / DAY) * DAY);
    const records = await ImmunizationRecord.find({
      _id: { $in: ids },
      status: { $in: ['Pending', 'Defaulter'] },
      scheduled_date: { $lt: today },
    }).populate('child_id', 'child_name guardian_contact');

    if (records.length !== ids.length || records.some((record) => !record.child_id)) {
      return res.status(400).json({ message: 'One or more records are missing or no longer overdue' });
    }
    if (!process.env.TEXTBEE_API_KEY || !process.env.TEXTBEE_DEVICE_ID) {
      return res.status(500).json({ message: 'TextBee API key and device ID must be configured' });
    }

    const results = [];
    for (const record of records) {
      const message = messageFor(record);
      let deliveryStatus = 'Failed';
      let gateway_message_id;
      let error;

      try {
        const response = await fetch(TEXTBEE_URL, {
          method: 'POST',
          headers: {
            'x-api-key': process.env.TEXTBEE_API_KEY,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            recipients: [record.child_id.guardian_contact],
            message,
            deviceId: process.env.TEXTBEE_DEVICE_ID,
          }),
        });
        const responseText = await response.text();
        let responseBody;
        if (responseText) {
          try {
            responseBody = JSON.parse(responseText);
          } catch {
            responseBody = null;
          }
        }
        if (response.ok) {
          deliveryStatus = 'Sent';
          gateway_message_id = gatewayMessageId(responseBody);
        } else {
          error = (responseBody && responseBody.message) || `TextBee request failed (${response.status})`;
        }
      } catch (err) {
        error = err.message;
      }

      const log = await SmsLog.create({
        record_id: record._id,
        recipient_number: record.child_id.guardian_contact,
        message_body: message,
        gateway_message_id,
        delivery_status: deliveryStatus,
        sent_at: new Date(),
      });
      results.push({
        record_id: String(record._id),
        delivery_status: deliveryStatus,
        gateway_message_id: log.gateway_message_id,
        ...(error ? { error } : {}),
      });
    }

    res.json({ results });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

router.get('/logs', async (req, res) => {
  try {
    const logs = await SmsLog.find()
      .sort({ sent_at: -1 })
      .limit(100)
      .populate({
        path: 'record_id',
        select: 'child_id vaccine_name dose_number',
        populate: { path: 'child_id', select: 'child_name' },
      })
      .lean();
    res.json(logs);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

module.exports = router;
