const $ = (id) => document.getElementById(id);
const API = "https://base.blockscout.com/api/v2";
const RPC = "https://mainnet.base.org";

let current = null;

function validAddress(v){
  return /^0x[a-fA-F0-9]{40}$/.test(v.trim());
}
function fmt(n){
  const x = Number(n);
  if (!Number.isFinite(x)) return "—";
  return new Intl.NumberFormat("en-US",{maximumFractionDigits:2}).format(x);
}
function short(a){ return a.slice(0,6)+"…"+a.slice(-4); }

async function getJson(url, opts={}){
  const r = await fetch(url, { ...opts, headers:{Accept:"application/json",...(opts.headers||{})} });
  if(!r.ok) throw new Error("HTTP "+r.status);
  return r.json();
}

async function rpc(method, params=[]){
  const data = await getJson(RPC,{
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})
  });
  if(data.error) throw new Error(data.error.message || "RPC error");
  return data.result;
}

async function analyze(address){
  // Blockscout instance API gives richer read-only data. If it is unavailable,
  // we fall back to Base's public RPC for balance + nonce.
  let counters=null, info=null, txs=null;
  try { counters = await getJson(`${API}/addresses/${address}/counters`); } catch(e){}
  try { info = await getJson(`${API}/addresses/${address}`); } catch(e){}
  try { txs = await getJson(`${API}/addresses/${address}/transactions?filter=to%20%7C%20from`); } catch(e){}

  let balanceWei = null, nonce = null;
  try { balanceWei = await rpc("eth_getBalance",[address,"latest"]); } catch(e){}
  try { nonce = await rpc("eth_getTransactionCount",[address,"latest"]); } catch(e){}

  const txCount = counters?.transactions_count != null ? Number(counters.transactions_count) : (nonce != null ? parseInt(nonce,16) : 0);
  const transfers = counters?.token_transfers_count != null ? Number(counters.token_transfers_count) : 0;
  const eth = balanceWei ? Number(BigInt(balanceWei))/1e18 : (info?.coin_balance ? Number(info.coin_balance)/1e18 : 0);

  const items = Array.isArray(txs?.items) ? txs.items : [];
  const contractInteractions = items.filter(t => t?.to?.is_contract || t?.created_contract).length;
  const success = items.filter(t => t?.status === "ok" || t?.status === "success").length;
  const recentDays = new Set(items.map(t => (t.timestamp || "").slice(0,10)).filter(Boolean)).size;

  // Community-made scoring model. It is intentionally NOT an eligibility model.
  let score = 0;
  score += Math.min(40, Math.log10(txCount + 1) * 13);
  score += Math.min(20, Math.log10(transfers + 1) * 10);
  score += Math.min(15, contractInteractions / 3);
  score += Math.min(15, recentDays * 1.5);
  score += Math.min(10, Math.log10(eth + 1) * 10);
  score = Math.max(0, Math.min(100, Math.round(score)));

  let tier = score >= 80 ? "High activity" : score >= 55 ? "Active user" : score >= 30 ? "Growing activity" : "Early / light activity";
  let contractSignal = items.length ? Math.round(Math.min(100, contractInteractions / Math.max(1, items.length) * 100)) + "%" : "Limited";

  return {address, txCount, transfers, eth, score, tier, contractSignal, recentDays, source: counters ? "Blockscout + Base RPC" : "Base RPC fallback"};
}

function allocationFor(score, model){
  const bases = {conservative:1500, balanced:5000, aggressive:12000};
  const multipliers = {conservative:0.55, balanced:1, aggressive:1.65};
  // A hypothetical curve; not a prediction of any real distribution.
  return Math.round((bases[model] * Math.pow(score/100,1.65) * multipliers[model]));
}

function render(d){
  current=d;
  $("shortAddress").textContent=short(d.address);
  $("explorerLink").href=`https://base.blockscout.com/address/${d.address}`;
  $("score").textContent=d.score;
  $("tier").textContent=d.tier;
  $("scoreText").textContent=`Read-only estimate using ${d.source}. Recent activity signals detected across ${d.recentDays} observed day(s).`;
  $("txCount").textContent=fmt(d.txCount);
  $("transferCount").textContent=fmt(d.transfers);
  $("balance").textContent=d.eth.toFixed(d.eth < 1 ? 5 : 3)+" ETH";
  $("contractScore").textContent=d.contractSignal;
  updateAllocation();

  const deg = d.score*3.6;
  $("score").parentElement.parentElement.style.background =
    `conic-gradient(#3976ff ${deg}deg, #1a2435 ${deg}deg)`;
}

function updateAllocation(){
  if(!current) return;
  $("allocation").textContent=fmt(allocationFor(current.score,$("model").value));
}

$("checker").addEventListener("submit", async (e)=>{
  e.preventDefault();
  $("error").textContent="";
  $("results").classList.add("hidden");
  const address=$("address").value.trim();
  if(!validAddress(address)){
    $("error").textContent="Please enter a valid 42-character EVM/Base address starting with 0x.";
    return;
  }
  $("loading").classList.remove("hidden");
  $("checkBtn").disabled=true;
  try{
    const d=await analyze(address);
    render(d);
    $("results").classList.remove("hidden");
    setTimeout(()=>$("results").scrollIntoView({behavior:"smooth",block:"start"}),50);
  }catch(err){
    console.error(err);
    $("error").textContent="Could not read Base data right now. Try again in a moment.";
  }finally{
    $("loading").classList.add("hidden");
    $("checkBtn").disabled=false;
  }
});

$("model").addEventListener("change", updateAllocation);

$("copyResult").addEventListener("click", async ()=>{
  if(!current) return;
  const text=`My Base activity score: ${current.score}/100\nHypothetical estimate: ${fmt(allocationFor(current.score,$("model").value))} $BASE\nUnofficial Base Airdrop Calculator`;
  try{ await navigator.clipboard.writeText(text); $("copyMsg").textContent="Copied!"; setTimeout(()=>$("copyMsg").textContent="",1500); }
  catch(e){ $("copyMsg").textContent="Copy failed"; }
});

$("shareX").addEventListener("click", ()=>{
  if(!current) return;
  const amount=fmt(allocationFor(current.score,$("model").value));
  const text=encodeURIComponent(`My Base activity score is ${current.score}/100 👀\n\nHypothetical estimate: ${amount} $BASE\n\nCheck yours with this free unofficial calculator 👇`);
  window.open(`https://x.com/intent/post?text=${text}&url=${encodeURIComponent(location.href)}`,"_blank","noopener,noreferrer");
});
