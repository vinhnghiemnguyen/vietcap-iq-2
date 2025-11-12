<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="UTF-8">
<title>Giao dịch nội bộ - CAFEF</title>
<style>
body {
  font-family: "Segoe UI", Tahoma, sans-serif;
  background: #f4f7fb;
  color: #1e2a3a;
  margin: 0;
}
header {
  background: #fff;
  border-bottom: 1px solid #d9e1f1;
  padding: 12px 16px;
  position: sticky;
  top: 0;
  z-index: 5;
}
h2 { margin: 0; color: #007acc; }
#controls {
  background: #fff;
  padding: 12px 16px;
  display: flex;
  align-items: center;
  gap: 12px;
  border-bottom: 1px solid #d9e1f1;
}
select, button {
  padding: 6px 10px;
  border-radius: 6px;
  border: 1px solid #ccc;
  font-size: 14px;
}
button {
  background: #007acc;
  color: #fff;
  border: none;
  cursor: pointer;
}
button:hover { filter: brightness(0.95); }

.group-section {
  margin: 20px 16px;
  background: #fff;
  border: 1px solid #d9e1f1;
  border-radius: 8px;
  padding: 12px;
  box-shadow: 0 2px 6px rgba(0,0,0,0.05);
}
.group-header {
  font-weight: 600;
  margin-bottom: 8px;
  color: #007acc;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
th, td {
  border: 1px solid #e1e5ee;
  padding: 6px 8px;
}
th {
  background: #f3f6fb;
  text-align: left;
}
td {
  background: #fff;
}
.loading {
  text-align: center;
  color: #888;
  margin-top: 20px;
}
</style>
</head>
<body>
<header>
  <h2>📈 Giao dịch nội bộ - CAFEF</h2>
</header>

<section id="controls">
  <label>Chọn nhóm:</label>
  <select id="groupSelect"></select>
  <button id="loadBtn">Tải dữ liệu</button>
</section>

<div id="content"></div>

<script>
const groups = {
  "VN30":["HPG","FPT","VIC","VND","SSI","MSN","MWG","PNJ","GAS","VCB","VNM","TCB","VPB","BID","CTG"],
  "Ngân hàng":["VCB","BID","CTG","TCB","VPB","MBB","ACB","LPB","STB","HDB","SHB","VIB"],
  "BĐS dân dụng":["VHM","NVL","KDH","DXG","NLG","PDR"],
  "Thép":["HPG","HSG","NKG","TLH","SMC"],
  "Chứng khoán":["SSI","VND","VCI","HCM","MBS","SHS","FTS"],
  "Bán lẻ":["MWG","FRT","DGW","PET"],
  "Thực phẩm":["MCH","MSN","VNM","QNS","SBT"],
  "Dầu khí":["PLX","PVD","PVS","BSR","OIL"],
  "Tiện ích":["POW","REE","NT2","PC1","GAS"],
  "Nước":["BWE","TDM","DNW","VCW"]
};

const groupSelect = document.getElementById("groupSelect");
const content = document.getElementById("content");
Object.keys(groups).forEach(g => {
  const opt = document.createElement("option");
  opt.value = g; opt.textContent = g;
  groupSelect.appendChild(opt);
});
groupSelect.value = "VN30";

function fmtDate(ms) {
  if (!ms) return "-";
  const t = parseInt(ms.match(/\d+/)[0]);
  const d = new Date(t);
  return `${d.getFullYear()}-${(d.getMonth()+1).toString().padStart(2,'0')}-${d.getDate().toString().padStart(2,'0')}`;
}

async function fetchData(ticker) {
  const res = await fetch(`/api/cafef/${ticker}?page=1&pageSize=10`);
  const data = await res.json();
  return data?.Data?.Data || [];
}

async function loadGroup() {
  content.innerHTML = `<div class="loading">⏳ Đang tải dữ liệu...</div>`;
  const group = groupSelect.value;
  const tickers = groups[group];
  const results = {};

  for (const t of tickers) {
    try {
      const data = await fetchData(t);
      if (data.length > 0) results[t] = data;
    } catch (err) {
      console.warn("Lỗi fetch", t, err);
    }
  }

  if (Object.keys(results).length === 0) {
    content.innerHTML = `<div class="loading">❌ Không có dữ liệu giao dịch.</div>`;
    return;
  }

  let html = "";
  for (const [ticker, arr] of Object.entries(results)) {
    html += `<div class="group-section">
      <div class="group-header">${ticker}</div>
      <table>
        <thead>
          <tr>
            <th>Người GD</th>
            <th>Chức vụ</th>
            <th>Liên quan</th>
            <th>SL trước</th>
            <th>Mua KH</th>
            <th>Bán KH</th>
            <th>Thực mua</th>
            <th>Thực bán</th>
            <th>SL sau</th>
            <th>Ghi chú</th>
            <th>% Sở hữu</th>
            <th>Ngày ĐK</th>
          </tr>
        </thead>
        <tbody>
          ${arr.map(r => `
            <tr>
              <td>${r.TransactionMan || '-'}</td>
              <td>${r.TransactionManPosition || '-'}</td>
              <td>${r.RelatedMan || '-'}</td>
              <td>${r.VolumeBeforeTransaction?.toLocaleString() || '-'}</td>
              <td>${r.PlanBuyVolume?.toLocaleString() || '-'}</td>
              <td>${r.PlanSellVolume?.toLocaleString() || '-'}</td>
              <td>${r.RealBuyVolume?.toLocaleString() || '-'}</td>
              <td>${r.RealSellVolume?.toLocaleString() || '-'}</td>
              <td>${r.VolumeAfterTransaction?.toLocaleString() || '-'}</td>
              <td>${r.TransactionNote || '-'}</td>
              <td>${(r.TyLeSoHuu*100).toFixed(2)}%</td>
              <td>${fmtDate(r.OrderDate)}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>`;
  }

  content.innerHTML = html;
}

document.getElementById("loadBtn").onclick = loadGroup;
</script>
</body>
</html>
