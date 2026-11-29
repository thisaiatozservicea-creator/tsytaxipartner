const admin = require("firebase-admin");

function getApp(name, envKey) {
  const raw = process.env[envKey];
  if (!raw) throw new Error(`${envKey} is missing`);

  const serviceAccount = JSON.parse(raw);

  return admin.apps.find(a => a.name === name) ||
    admin.initializeApp(
      { credential: admin.credential.cert(serviceAccount) },
      name
    );
}

module.exports = async (req, res) => {
  try {
    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    const authHeader = req.headers.authorization || "";
    if (!authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ error: "Authentication required" });
    }

    const bookingApp = getApp(
      "bookingApp",
      "BOOKING_FIREBASE_SERVICE_ACCOUNT"
    );

    const partnerApp = getApp(
      "partnerApp",
      "PARTNER_FIREBASE_SERVICE_ACCOUNT"
    );

    const bookingDb = bookingApp.firestore();
    const partnerDb = partnerApp.firestore();

    const decoded = await bookingApp.auth().verifyIdToken(
      authHeader.substring(7)
    );

    if (!process.env.ADMIN_UID || decoded.uid !== process.env.ADMIN_UID) {
      return res.status(403).json({ error: "Admin access denied" });
    }

    const { bookingId } = req.body || {};

    if (!bookingId || typeof bookingId !== "string") {
      return res.status(400).json({ error: "bookingId is required" });
    }

    const bookingRef = bookingDb.collection("bookings").doc(bookingId);
    const bookingSnap = await bookingRef.get();

    if (!bookingSnap.exists) {
      return res.status(404).json({ error: "Booking not found" });
    }

    const booking = bookingSnap.data();

    if (booking.status !== "ASSIGNED" || !booking.partnerId) {
      return res.status(400).json({
        error: "Booking is not assigned to a partner"
      });
    }

    const partnerSnap = await partnerDb
      .collection("partners")
      .where("partnerId", "==", booking.partnerId)
      .limit(1)
      .get();

    if (partnerSnap.empty) {
      return res.status(404).json({ error: "Partner not found" });
    }

    const partner = partnerSnap.docs[0].data();
    const fcmToken = partner.fcmToken;

    if (!fcmToken) {
      return res.status(400).json({
        error: "Partner has no registered notification token"
      });
    }

    const message = {
      token: fcmToken,
      notification: {
        title: "🚖 New TSY TAXI Booking",
        body: "You have been assigned a new booking. Open TSY TAXI Driver."
      },
      data: {
        type: "NEW_BOOKING",
        bookingId: bookingId,
        partnerId: String(booking.partnerId),
        click_action: "OPEN_BOOKING"
      },
      android: {
        priority: "high",
        notification: {
          channelId: "booking_alerts",
          sound: "default"
        }
      }
    };

    const messageId = await partnerApp.messaging().send(message);

    return res.status(200).json({
      success: true,
      message: "Booking notification sent",
      messageId
    });

  } catch (error) {
    console.error("Booking notification error:", error);

    return res.status(500).json({
      error: "Notification sending failed"
    });
  }
};
