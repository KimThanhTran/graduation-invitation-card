/**
 * wishes.js
 * =====================================================================
 *  [NƠI NHẬP DANH SÁCH LỜI CHÚC]
 * =====================================================================
 * Lời chúc khách gửi qua thiệp được tải TỰ ĐỘNG từ Google Sheet (cột Wish) mỗi lần mở trang.
 * Danh sách dưới đây chỉ dùng để THÊM lời chúc không có trong Sheet (vd nhận qua tin nhắn).
 *
 * Mỗi lời chúc là một object { name, message, image? }:
 *   name    — tên người gửi (bắt buộc)
 *   message — nội dung lời chúc (bắt buộc); xuống dòng bằng \n
 *   image   — (tuỳ chọn) ảnh đính kèm: đường dẫn trong repo, vd 'assets/images/wishes/ten.jpg',
 *             hoặc một link https tới ảnh
 *
 * Ví dụ:
 *   { name: 'Tên người gửi', message: 'Nội dung lời chúc', image: 'assets/images/wishes/ten.jpg' },
 *
 * Lưu ý: file này nằm công khai trên GitHub — chỉ thêm lời chúc người gửi đồng ý công khai.
 */
window.WISHES = [
];
