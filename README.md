# หร่อยของแท่ เว็บสั่งอาหาร

- `public/` หน้าเว็บ (ลูกค้า เด็กเสิร์ฟ `/#staff` เจ้าของร้าน `/#owner`)
- `api/index.js` เซิร์ฟเวอร์และฐานข้อมูล Postgres สร้างตารางกับเมนูตัวอย่างให้เองครั้งแรก
- ต้องมีตัวแปร `DATABASE_URL` (Vercel ใส่ให้เมื่อเชื่อม Neon จากหน้า Storage)

เปิดในเครื่อง: `npm install` แล้ว `DATABASE_URL=... node dev.js`
ทดสอบ: `DATABASE_URL=<ฐานข้อมูลว่าง> node --test test/api.test.js`

ลืมรหัสเจ้าของร้าน: เปิด SQL Editor ของ Neon แล้วรัน `delete from settings where k = 'auth';` จากนั้นเปิด `/#owner` ตั้งรหัสใหม่ทันที
