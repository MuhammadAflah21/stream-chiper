    # Bahan Presentasi: Stream Cipher LFSR Engine

    ## Slide 1: Judul Presentasi

    **Stream Cipher LFSR Engine**
    Simulasi Enkripsi dan Dekripsi Aliran Bit Berbasis Right-Shift LFSR dan Operasi XOR pada GF(2)

    - Tim Penyusun: Mufaddhol, Aflah Mufa, Agung Barkah, Fakhri Zaki, Aprilia Ramadani
    ---

    ## Slide 2: Gambaran Umum & Tujuan

    **Masalah yang Dijawab**
    - Mekanisme kriptografi tingkat bit (konversi teks ke biner, pergeseran register, dan operasi XOR) sulit dibayangkan hanya lewat perhitungan statis di kertas.
    - Kesalahan memilih kunci awal (seperti seed bernilai nol semua) atau posisi tap sering tidak disadari dampaknya terhadap pengulangan pola kunci.

    **Fungsi Utama Sistem**
    - Mensimulasikan proses enkripsi dan dekripsi stream cipher secara deterministik menggunakan Linear Feedback Shift Register (LFSR).
    - Memvisualisasikan perpindahan setiap bit secara langsung dari input teks hingga output biner, heksadesimal, dan teks hasil dekripsi.
    - Menyediakan verifikasi hitungan manual per siklus clock untuk kebutuhan pembelajaran maupun praktikum kriptografi.

    ---

    ## Slide 3: Konsep Dasar Stream Cipher & LFSR

    **Cara Kerja Stream Cipher**
    - Memproses pesan bit demi bit, berbeda dengan block cipher yang memotong data dalam ukuran blok tetap.
    - Setiap bit pesan (plaintext) dikombinasikan dengan satu bit kunci (keystream) memakai operasi XOR.
    - Proses enkripsi dan dekripsi bersifat simetris: meng-XOR-kan ciphertext dengan keystream yang sama mengembalikan pesan asli.

    **Peran LFSR sebagai Pembangkit Keystream**
    - LFSR membangkitkan deretan bit acak semu (pseudo-random) yang panjang hanya dari sebuah kunci awal yang pendek.
    - Karena operasinya murni pergeseran bit dan penjumlahan modulo 2, komputasinya sangat ringan dan cepat.
    - Sifat deterministiknya menjamin pengirim dan penerima menghasilkan keystream identik selama memakai seed dan posisi tap yang sama.

    ---

    ## Slide 4: Komponen Inti LFSR Engine

    - **Panjang Register (n)**: menentukan jumlah sel bit di dalam register (pada proyek ini mendukung 3 hingga 16 bit) serta batas periode maksimum siklus sebesar `2^n - 1`.
    - **Initial Seed**: nilai biner awal sepanjang n-bit yang diisikan ke register (dari MSB di kiri ke LSB di kanan). Seed `000...0` dilarang karena membuat register terjebak menghasilkan bit 0 selamanya.
    - **Posisi Tap (Polinomial GF(2))**: indeks sel register yang nilainya diambil untuk menghitung umpan balik. Polinomial primitif (misalnya `x^4 + x + 1` dengan tap `b1` dan `b0`) menghasilkan siklus periode penuh sebelum pola berulang.
    - **Fungsi Umpan Balik XOR**: menjumlahkan bit pada seluruh posisi tap aktif di medan biner GF(2) untuk membentuk satu bit baru `b_new`.

    ---

    ## Slide 5: Alur Kerja & Siklus Perhitungan

    Setiap teks input dikonversi ke deretan biner 8-bit Big-Endian (UTF-8/ASCII). Untuk setiap bit pesan, mesin menjalankan satu siklus clock berikut:

    1. **Ekstraksi Tap & Evaluasi XOR**: bit pada posisi tap aktif ditarik dan di-XOR-kan untuk menghasilkan bit umpan balik `b_new`.
    2. **Pengeluaran Keystream**: bit paling kanan (`b0` / LSB) dikeluarkan dari register menjadi bit keystream `K_t`.
    3. **Pergeseran Kanan (Right-Shift)**: seluruh bit register bergeser satu posisi ke kanan (`b_{n-1} -> ... -> b0`), lalu `b_new` masuk mengisi posisi paling kiri (`b_{n-1}`).
    4. **Enkripsi & Dekripsi Bitwise**: bit pesan di-XOR-kan dengan `K_t`:
    - Enkripsi: `C_t = P_t ⊕ K_t` (ditampilkan dalam Biner & Hex agar aman dari karakter non-cetak).
    - Dekripsi: `P_t = C_t ⊕ K_t` (menerima input Hex atau Biner kelipatan 8-bit).

    ---

    ## Slide 6: Struktur & Implementasi Proyek

    Kode dibagi secara modular berdasarkan tanggung jawab masing-masing berkas:

    - `src/core/lfsrEngine.js`: logika inti kriptografi murni tanpa ketergantungan DOM. Menggunakan operasi bitmask integer, paritas bit-folding `O(1)`, `Uint8Array` untuk aliran bit, preset polinomial primitif 3 sampai 16 bit, serta deteksi siklus berulang dengan `Int32Array`.
    - `src/state/simulationStore.js`: pengelola state terpusat, validasi konfigurasi (pencegahan all-zero seed, tap kosong, format Hex/Biner), dan penjadwal Auto-Play.
    - `src/ui/connectorLayer.js`: menggambar jalur panah sinyal tap, umpan balik, dan output secara dinamis memakai SVG.js yang tersinkronisasi dengan ukuran layar.
    - `src/ui/stageAnimator.js`: menjalankan animasi perpindahan token bit 3 fase dengan GSAP 3, Flip, dan MotionPathPlugin.
    - `src/ui/domRenderer.js` & `src/main.js`: menghubungkan kontrol interaksi, matriks XOR, pemetaan 8-bit, dan alur masuk aplikasi.
    - `index.html`, `styles/palette.css`, `styles/layout.css`: antarmuka web fokus simulasi dengan penyorotan warna semantik untuk tap, feedback, keystream, dan hasil XOR.

    ---

    ## Slide 7: Simulasi Singkat Aliran Bit

    **Parameter Uji**
    - Input: 4 bit pertama huruf `'A'` (ASCII `65` = `01000001`), diambil `P = 0100`
    - Register: 4-bit (`b3 b2 b1 b0`), Seed awal `1001`, Tap `b1` dan `b0` (`b_new = b1 ⊕ b0`)

    | Clock | Register Awal | Hitung `b_new = b1 ⊕ b0` | Keluar `K_t = b0` | Register Baru | Bit `P_t` | Hasil `C_t = P_t ⊕ K_t` |
    | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
    | 1 | `1001` | `0 ⊕ 1 = 1` | `1` | `1100` | `0` | `0 ⊕ 1 = 1` |
    | 2 | `1100` | `0 ⊕ 0 = 0` | `0` | `0110` | `1` | `1 ⊕ 0 = 1` |
    | 3 | `0110` | `1 ⊕ 0 = 1` | `0` | `1011` | `0` | `0 ⊕ 0 = 0` |
    | 4 | `1011` | `1 ⊕ 1 = 0` | `1` | `0101` | `0` | `0 ⊕ 1 = 1` |

    **Verifikasi Simetris**
    - Enkripsi: `P (0100) ⊕ K (1001) = C (1101)`
    - Dekripsi: `C (1101) ⊕ K (1001) = P (0100)` (pesan kembali tepat seperti semula)

    ---

    ## Slide 8: Penutup & Terima Kasih

    **Kesimpulan**
    - Stream Cipher LFSR Engine bekerja dengan membangkitkan keystream pseudo-acak secara deterministik melalui siklus pergeseran bit dan umpan balik XOR pada GF(2), lalu menerapkannya secara simetris ke aliran bit pesan untuk enkripsi maupun dekripsi.

    **Terima Kasih**
    - Terima kasih atas perhatiannya.
    - Silakan apabila ada pertanyaan atau hal yang ingin didiskusikan lebih lanjut.
    