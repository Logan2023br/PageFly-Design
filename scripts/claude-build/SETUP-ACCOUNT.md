# Dựng Claude Build ở một tài khoản Claude khác

Khi tài khoản đang chạy hết lượt (lỗi "You've hit your 5-hour limit"), build tiếp bằng tài khoản khác.
Mỗi tài khoản dựng **một lần** theo các bước dưới; sau đó đổi qua lại chỉ là **một nút** trên panel.

Mọi cách làm (quy trình, tiêu chí, skill review) nằm trong repo này, nên tài khoản mới không phải copy gì ngoài 4 thứ dưới đây.

## 1. Tạo routine ở tài khoản mới (claude.ai → Code → Scheduled → New)

| Mục | Giá trị |
|---|---|
| Tên | `Claude Build PFD` |
| Repo | `Logan2023br/PageFly-Design` (tài khoản này phải nối GitHub có quyền đọc repo) |
| Instructions | dán **nguyên phần dưới đường kẻ** trong `scripts/claude-build/routine-prompt.md` |
| Model | **Opus 5.5** |
| Connector | **PageFly**, đăng nhập vào store **loganpagefly.myshopify.com** |
| Network access | **Full** |
| Biến môi trường | `PFD_API_KEY` = giá trị `CLAUDE_BUILD_API_KEY` trong `/opt/pagefly-design/.env.production.local` trên VPS (giống hệt routine của tài khoản chính) |
| Setup script | cài Playwright + Chromium (như routine chính) |
| Trigger | thêm **API** |

Skill: **không cần gắn**. Routine đọc `review-collection-pages` từ `scripts/claude-build/skills/` khi không có skill gắn sẵn (gắn thêm cũng được).

## 2. Lấy trigger của routine mới

Ở trigger **API** của routine: copy **URL** (`https://api.anthropic.com/v1/claude_code/routines/trig_…/fire`) và tạo **token** (`sk-ant-oat01-…`). Token chỉ hiện một lần — dán ngay vào bước 3.

## 3. Thêm vào PageFly Design

Admin → Collection pages → Claude Build → **+ Thêm tài khoản** → tên (vd "Tài khoản Tú"), URL, token → **Lưu**.
Token lưu trên server, panel chỉ hiện 4 ký tự cuối.

## 4. Đổi tài khoản (mỗi lần cần)

Bấm **Dùng tài khoản này** ở tài khoản muốn dùng:
- từ lúc đó "Start build", "Gọi lại routine" và mọi lần tự gọi đều đi tới tài khoản đó;
- các bộ đang **chờ build** được giao cho nó ngay;
- bộ đang dở vì tài khoản cũ hết lượt: bấm **Tiếp tục** ở bộ đó — nó làm tiếp từ bước đã dừng, bằng tài khoản mới.

Hết lượt ở tài khoản mới thì bấm lại về tài khoản cũ khi nó đã hồi lượt (lỗi ghi giờ reset).

## Ghi chú

- Các tài khoản dùng chung một hàng đợi, một store Logan và một PageFly Design: đổi tài khoản không mất gì.
- Sửa quy trình (`routine-instructions.md`, `criteria-premium.md`) có hiệu lực cho mọi tài khoản ngay khi push. Chỉ khi phần dưới đường kẻ của `routine-prompt.md` đổi mới phải dán lại Instructions ở **từng** tài khoản.
