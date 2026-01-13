const express = require('express');
const bodyParser = require('body-parser');
const session = require('express-session');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = 3000;

// --- AYARLAR ---
app.set('view engine', 'ejs');
app.use(express.static('public')); // CSS, JS ve Resimler için
app.use(bodyParser.urlencoded({ extended: true }));

// Oturum (Session) Ayarları
app.use(session({
    secret: 'gizli-anahtar-kedi-kopek',
    resave: false,
    saveUninitialized: true
}));

// Resim Yükleme Ayarı (Multer)
// Yüklenen resimler 'public/uploads' klasörüne kaydedilir
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, 'public/uploads/')
    },
    filename: function (req, file, cb) {
        // Dosya isminin sonuna tarih ekleyerek benzersiz yapıyoruz
        cb(null, Date.now() + path.extname(file.originalname)) 
    }
});
const upload = multer({ storage: storage });

// --- VERİTABANI YARDIMCISI (JSON OKU/YAZ) ---
const readData = (filename) => {
    try {
        const data = fs.readFileSync(`./data/${filename}`, 'utf8');
        return JSON.parse(data);
    } catch (err) {
        return []; // Dosya yoksa veya hatalıysa boş dizi dön
    }
};

const writeData = (filename, content) => {
    fs.writeFileSync(`./data/${filename}`, JSON.stringify(content, null, 2));
};

// --- ROTALAR (ROUTES) ---

// 1. ANASAYFA
app.get('/', (req, res) => {
    const pets = readData('pets.json');
    res.render('index', { user: req.session.user, pets: pets });
});

// 2. GİRİŞ & KAYIT SAYFASI
app.get('/login', (req, res) => {
    // Eğer zaten giriş yapmışsa yönlendir
    if (req.session.user) return res.redirect('/');
    res.render('login', { user: null, error: null });
});

// YENİ KAYIT İŞLEMİ (Yaş ve Cinsiyet Eklendi)
app.post('/register', (req, res) => {
    const users = readData('users.json');
    const { fullname, email, password, age, gender } = req.body;
    
    // Email kontrolü: Daha önce kayıt olunmuş mu?
    if(users.find(u => u.email === email)) {
        return res.render('login', { user: null, error: 'Bu email adresi zaten kullanılıyor!' });
    }

    // Yeni kullanıcıyı oluştur
    const newUser = {
        id: uuidv4(),
        fullname,
        email,
        password,
        age,      // Yeni alan
        gender,   // Yeni alan
        role: 'user', // Varsayılan olarak normal kullanıcı
        favorites: []
    };

    // Veritabanına kaydet
    users.push(newUser);
    writeData('users.json', users);

    // Kayıt başarılı, giriş sayfasına yönlendir (veya direkt giriş yaptırılabilir)
    res.redirect('/login');
});

// GİRİŞ İŞLEMİ (Özel Admin Kontrolü Eklendi)
app.post('/login', (req, res) => {
    const users = readData('users.json');
    const { email, password } = req.body;

    // --- GİZLİ ADMIN GİRİŞİ (Veritabanından bağımsız) ---
    if (email === 'admin@petconnect.com' && password === '1234') {
        req.session.user = {
            id: 'admin-super-id',
            fullname: 'Sistem Yöneticisi',
            email: 'admin@petconnect.com',
            role: 'admin'
        };
        return res.redirect('/admin');
    }
    // ----------------------------------------------------

    // Normal kullanıcı kontrolü
    const user = users.find(u => u.email === email && u.password === password);

    if (user) {
        req.session.user = user;
        // Kullanıcı veritabanında admin olarak işaretlendiyse de admin paneline gidebilir
        if(user.role === 'admin') res.redirect('/admin');
        else res.redirect('/');
    } else {
        res.render('login', { user: null, error: 'Hatalı e-posta veya şifre!' });
    }
});

// ÇIKIŞ YAPMA
app.get('/logout', (req, res) => {
    req.session.destroy();
    res.redirect('/');
});

// 3. ADMIN PANELI (Sadece Adminler Girebilir)
app.get('/admin', (req, res) => {
    if (!req.session.user || req.session.user.role !== 'admin') {
        return res.redirect('/login');
    }
    
    const pets = readData('pets.json');
    const applications = readData('applications.json');
    res.render('admin', { user: req.session.user, pets, applications });
});

// Admin: Yeni Hayvan Ekleme
app.post('/admin/add-pet', upload.single('image'), (req, res) => {
    const pets = readData('pets.json');
    
    const newPet = {
        id: uuidv4(),
        name: req.body.name,
        type: req.body.type, // kedi veya kopek
        age: req.body.age,
        desc: req.body.desc,
        // Eğer resim yüklenmediyse varsayılan bir resim ata
        image: req.file ? `/uploads/${req.file.filename}` : 'https://via.placeholder.com/300',
        status: 'Müsait'
    };
    
    pets.push(newPet);
    writeData('pets.json', pets);
    res.redirect('/admin');
});

// Admin: Hayvan Silme
app.post('/admin/delete-pet/:id', (req, res) => {
    let pets = readData('pets.json');
    // ID'si eşleşmeyenleri tut, eşleşeni çıkar (Silme Mantığı)
    pets = pets.filter(p => p.id !== req.params.id);
    writeData('pets.json', pets);
    res.redirect('/admin');
});

// Admin: Başvuru Onay/Red İşlemi
app.post('/admin/app-status/:id', (req, res) => {
    const applications = readData('applications.json');
    const pets = readData('pets.json'); // Hayvanları da oku
    
    const appIndex = applications.findIndex(a => a.id === req.params.id);
    
    if(appIndex > -1) {
        const currentApp = applications[appIndex];
        currentApp.status = req.body.status; // 'Onaylandı' veya 'Reddedildi'
        
        // EĞER BAŞVURU ONAYLANDIYSA:
        if (req.body.status === 'Onaylandı') {
            // 1. Hayvanı bul
            const petIndex = pets.findIndex(p => p.id === currentApp.petId);
            if (petIndex > -1) {
                // 2. Hayvanın durumunu değiştir
                pets[petIndex].status = 'Sahiplenildi';
                writeData('pets.json', pets); // Hayvan dosyasını güncelle
            }
            
            // 3. (İsteğe bağlı) Aynı hayvana yapılan diğer bekleyen başvuruları reddet
            applications.forEach(app => {
                if (app.petId === currentApp.petId && app.id !== currentApp.id && app.status === 'Beklemede') {
                    app.status = 'Reddedildi (Başkası Sahiplendi)';
                }
            });
        }

        writeData('applications.json', applications); // Başvuruları güncelle
    }
    res.redirect('/admin');
});
// 4. HAYVAN DETAY VE BAŞVURU SAYFASI
app.get('/pet/:id', (req, res) => {
    const pets = readData('pets.json');
    const pet = pets.find(p => p.id === req.params.id);
    
    if (!pet) return res.redirect('/'); // Hayvan bulunamazsa anasayfaya at
    
    res.render('pet-details', { user: req.session.user, pet });
});

// Başvuru Yapma
app.post('/apply', (req, res) => {
    // Giriş yapmamışsa başvuru yapamaz
    if (!req.session.user) return res.redirect('/login');
    
    const applications = readData('applications.json');
    
    const newApp = {
        id: uuidv4(),
        userId: req.session.user.id,
        userName: req.session.user.fullname,
        userEmail: req.session.user.email,
        petId: req.body.petId,
        petName: req.body.petName,
        note: req.body.note,
        status: 'Beklemede'
    };
    
    applications.push(newApp);
    writeData('applications.json', applications);
    
    // Başvurudan sonra profile yönlendir
    res.redirect('/profile');
});

// 5. KULLANICI PROFİLİ
app.get('/profile', (req, res) => {
    if (!req.session.user) return res.redirect('/login');
    
    const applications = readData('applications.json');
    // Sadece bu kullanıcının başvurularını filtrele
    const myApps = applications.filter(a => a.userId === req.session.user.id);
    
    res.render('profile', { user: req.session.user, myApps });
});

// 6. HAKKIMIZDA
app.get('/about', (req, res) => {
    res.render('about', { user: req.session.user });
});

// SUNUCUYU BAŞLAT
app.listen(PORT, () => {
    console.log(`Sunucu http://localhost:${PORT} adresinde çalışıyor...`);
});