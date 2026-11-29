// Cờ tính năng đọc lúc build (biến môi trường Vercel).
//
// GAMES_ENABLED: khu game (Gia Viên Dược Thảo, HIU Y Quán, Game Hub) trong Study OS.
// Mặc định TẮT theo yêu cầu chủ dự án (2026-11-29): ẩn mọi lối vào game, route /garden
// quay về trang chủ. Dữ liệu game và bảng Supabase giữ nguyên, không xóa.
// Bật lại: đặt VITE_GAMES_ENABLED=true trên Vercel rồi build lại.
export const GAMES_ENABLED=String((import.meta.env as Record<string,string|undefined>).VITE_GAMES_ENABLED||'').trim().toLowerCase()==='true';
