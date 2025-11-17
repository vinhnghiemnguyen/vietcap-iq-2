import fetch from 'node-fetch'; // Bạn có thể cần chạy `npm install node-fetch`

async function checkToken() {
  const url = "https://finance.vietstock.vn/";
  console.log(`Đang fetch đến: ${url}`);

  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
      }
    });

    if (!response.ok) {
      console.error(`Lỗi! Status Code: ${response.status}`);
      return;
    }

    const html = await response.text();

    // Dùng Regex để tìm token
    const match = html.match(/name="__RequestVerificationToken" type="hidden" value="([^"]*)"/);

    if (match && match[1]) {
      console.log("\n✅ THÀNH CÔNG! Đã tìm thấy token:");
      console.log(match[1]); // In token
    } else {
      console.log("\n❌ THẤT BẠI! Không tìm thấy token trong HTML tĩnh.");
      console.log("Điều này có nghĩa là token được tạo bởi JavaScript.");
      
      // ===============================================
      // === IN NỘI DUNG ĐÃ FETCH ĐỂ KIỂM TRA ===
      // ===============================================
      console.log("\n--- BẮT ĐẦU NỘI DUNG HTML (3000 KÝ TỰ ĐẦU) ---");
      console.log(html.slice(0, 3000));
      console.log("--- KẾT THÚC NỘI DUNG HTML ---");
    }

  } catch (e) {
    console.error("Đã xảy ra lỗi:", e.message);
  }
}

checkToken();