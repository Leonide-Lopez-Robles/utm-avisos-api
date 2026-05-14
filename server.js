require('dotenv').config();
const express = require('express');
const admin   = require('firebase-admin');
const cron    = require('node-cron');
const cors    = require('cors');

const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const db        = admin.firestore();
const messaging = admin.messaging();

const app  = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

app.get('/', (_, res) => res.json({ ok: true, servicio: 'UTM Avisos API' }));

app.post('/crearAviso', async (req, res) => {
  const { titulo, descripcion, tipo, fechaEvento, creadoPor, modoEnvio = 'inmediato', fechaEnvio } = req.body;
  if (!titulo || !descripcion || !tipo || !fechaEvento || !creadoPor) {
    return res.status(400).json({ error: 'Faltan campos obligatorios' });
  }
  try {
    const docRef = db.collection('avisos').doc();
    const aviso  = {
      id: docRef.id, titulo, descripcion, tipo, fechaEvento,
      creadoEn: new Date().toISOString(), creadoPor, modoEnvio,
      fechaEnvio: modoEnvio === 'programado' ? fechaEnvio : null,
      notificacionEnviada: false,
    };
    await docRef.set(aviso);
    if (modoEnvio === 'inmediato') {
      await enviarPushATodos({ titulo, descripcion, tipo, avisoId: docRef.id });
      await docRef.update({ notificacionEnviada: true });
    }
    return res.status(200).json({ ok: true, id: docRef.id });
  } catch (err) {
    console.error('[crearAviso]', err);
    return res.status(500).json({ error: err.message });
  }
});

app.get('/obtenerAvisos', async (req, res) => {
  try {
    let query = db.collection('avisos').orderBy('creadoEn', 'desc');
    if (req.query.tipo) query = query.where('tipo', '==', req.query.tipo);
    const snap   = await query.limit(100).get();
    
    const avisos = snap.docs
      .map(d => d.data())
      .filter(aviso => aviso.notificacionEnviada === true); 

    return res.status(200).json(avisos);
  } catch (err) {
    console.error('[obtenerAvisos]', err);
    return res.status(500).json({ error: err.message });
  }
});

cron.schedule('* * * * *', async () => {
  const ahora = new Date().toISOString();
  try {
    const snap = await db.collection('avisos')
      .where('modoEnvio',           '==', 'programado')
      .where('notificacionEnviada', '==', false)
      .where('fechaEnvio',          '<=', ahora)
      .get();
    if (snap.empty) return;
    const lote = db.batch();
    for (const doc of snap.docs) {
      const a = doc.data();
      await enviarPushATodos({ titulo: a.titulo, descripcion: a.descripcion, tipo: a.tipo, avisoId: doc.id });
      lote.update(doc.ref, { notificacionEnviada: true });
    }
    await lote.commit();
  } catch (err) {
    console.error('[Cron]', err);
  }
});

async function enviarPushATodos({ titulo, descripcion, tipo, avisoId }) {
  const mensaje = {
    topic: 'avisos_utm',
    notification: { title: titulo, body: descripcion },
    data: { tipo, avisoId, click_action: 'FLUTTER_NOTIFICATION_CLICK' },
    android: { 
  priority: 'high', 
  notification: { 
    channelId: 'utm_avisos', 
    color: '#800000',
    defaultSound: true 
  } 
},
  };
  const id = await messaging.send(mensaje);
  console.log(`[FCM] Enviado → ${id}`);
}

app.listen(PORT, () => console.log(`🚀 UTM Avisos API corriendo en puerto ${PORT}`));
