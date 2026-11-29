// Cờ tính năng đọc lúc build (biến môi trường Vercel).
//
// GAMES_ENABLED: khu game (Gia Viên Dược Thảo, HIU Y Quán, Game Hub) trong Study OS.
// Mặc định TẮT theo yêu cầu chủ dự án (2026-11-29): ẩn mọi lối vào game, route /garden
// quay về trang chủ. Dữ liệu game và bảng Supabase giữ nguyên, không xóa.
// Bật lại: đặt VITE_GAMES_ENABLED=true trên Vercel rồi build lại.
// So sánh trực tiếp để Vite thay bằng hằng số lúc build và minifier bỏ hẳn nhánh game khỏi bundle.
export const GAMES_ENABLED=(import.meta.env as Record<string,string|undefined>).VITE_GAMES_ENABLED==='true';
