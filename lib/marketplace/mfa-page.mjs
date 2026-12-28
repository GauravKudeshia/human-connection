import qrcode from "qrcode-generator";
import { requireCondition as need } from "./errors.mjs";

export const factorPath="/api/marketplace/auth/second-factor";

export async function factorForm(request,origin,csrf) {
  need(request.method==="POST" && request.headers.get("origin")===origin &&
    request.headers.get("content-type")?.split(";")[0]==="application/x-www-form-urlencoded",
    "ORIGIN_DENIED","Use the staff verification form.",403);
  const reader=request.body?.getReader();
  need(reader,"VALIDATION","Enter your code.",400);
  const data=new Uint8Array(512);
  let size=0;
  while (true) {
    const {done,value}=await reader.read();
    if(done) break;
    if(size+value.length>data.length) {
      await reader.cancel();
      need(false,"TOO_LARGE","Use the staff verification form.",413);
    }
    data.set(value,size);
    size+=value.length;
  }
  const fields=new URLSearchParams(new TextDecoder().decode(data.subarray(0,size)));
  need(fields.get("csrf")===csrf && fields.getAll("csrf").length===1 &&
    fields.getAll("action").length===1 && fields.getAll("code").length<=1,
    "ORIGIN_DENIED","Use the staff verification form.",403);
  return {action:fields.get("action"),value:(fields.get("code") || "").trim()};
}

function documentPage(title,body,status=200) {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="same-origin">
<title>${title} · Stay a Sec</title><style>
*{box-sizing:border-box}body{margin:0;background:#faf7f0;color:#2a3b31;font:1rem/1.55 system-ui,sans-serif}
main{width:min(100% - 24px,480px);margin:clamp(12px,6vh,70px) auto;padding:clamp(18px,5vw,36px);border:1px solid #d6d5c4;border-radius:26px;background:#fffef9}
header{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap}
strong{font-size:1.35rem;letter-spacing:-.05em}strong span{color:#a3472e}small{color:#475642;font-size:.84rem}
h1{font:600 clamp(1.68rem,5vw,2.1rem)/1.15 Georgia,serif;margin:1.2rem 0 .8rem}
p{margin:.7rem 0 1rem}form{margin-top:1rem}label{display:block;font-weight:600}input,button,.go{width:100%;border-radius:14px;padding:12px;font:inherit;min-height:48px}
input{background:white;border:1px solid #737b66;margin:6px 0 14px;color:#212c25;font-size:1.1rem}
input[inputmode=numeric]{letter-spacing:.32em;text-align:center;font-size:1.35rem}
button,.go{background:#354f3b;color:white;border:none;cursor:pointer;text-decoration:none;display:block;text-align:center;font-weight:600}
button:hover,.go:hover{background:#243d2a}summary{cursor:pointer;padding:12px 0;color:#364c39}
:focus-visible{outline:3px solid #aa482e;outline-offset:3px}
.quiet{color:#405039;background:transparent;text-decoration:underline}.quiet:hover{background:#eef0e5}
[role=alert]{padding:12px;background:#fae4d7;color:#6e2411;border-radius:10px}
svg{display:block;margin:auto;width:min(100%,252px);height:auto;shape-rendering:crispEdges}
code{display:block;padding:6px;font:1rem/1.55 monospace;overflow-wrap:anywhere;background:#eef0e5}
</style></head><body><main><header><strong>stay a sec<span>.</span></strong><small>Staff verification</small></header>
<h1>${title}</h1>${body}</main></body></html>`,{status,headers:{
    "Content-Type":"text/html; charset=utf-8","Cache-Control":"private, no-store",
    "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "Referrer-Policy":"same-origin","X-Frame-Options":"DENY","X-Content-Type-Options":"nosniff","X-Robots-Tag":"noindex, nofollow",
  }});
}

export function factorPage({stage,otp},csrf,invalid=false) {
  // The page has no scripts or external assets. Only locally generated values enter HTML.
  const form=(action,contents)=>`<form action="${factorPath}" method="post" autocomplete="off">
    <input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="action" value="${action}">${contents}</form>`;
  let title="Check your phone";
  let intro="<p>Enter the current code for Stay a Sec in Google Authenticator.</p>";
  if(stage==="setup") {
    title="Set up your authenticator";
    intro="<p>Enter the private setup code saved on your computer. You’ll use your phone in the next step.</p>";
  } else if(stage==="pair") {
    const qr=qrcode(0,"M");
    qr.addData(otp.toString());
    qr.make();
    title="Connect your phone";
    intro=`<p>In Google Authenticator, tap <b>+</b> and choose <b>Scan a QR code</b>. Keep this page private.</p>
      ${qr.createSvgTag({cellSize:4,scalable:true,title:"Stay a Sec authenticator setup QR code"})}
      <details><summary>Can’t scan the code?</summary><p>Choose Enter a setup key, name it Stay a Sec and select Time based.</p><code>${otp.secret.base32}</code></details>`;
  }
  const input=stage==="setup" ?
    form("setup",'<label for="setup">One-time setup code</label><input id="setup" name="code" required maxlength="80" autocapitalize="none" spellcheck="false" autocomplete="off"><button>Show my QR code</button>') :
    form("verify",'<label for="otp">Six-digit code</label><input id="otp" name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required autocomplete="one-time-code"><button>Verify code</button>');
  const backup=stage==="verify"?`<details><summary>Lost access to your phone?</summary>
    <p>Use one saved recovery code to pair a replacement phone. You’ll need a fresh code from the new phone to sign in.</p>
    ${form("recover",'<label for="recovery">Recovery code</label><input type="password" id="recovery" name="code" required maxlength="80" autocomplete="off"><button>Pair another phone</button>')}</details>`:"";
  return documentPage(title,intro+(invalid?'<p role="alert">That code didn’t work. Check the code and try again. If you already used it, wait for the next one.</p>':"")+
    input+backup+form("cancel",'<button class="quiet">Cancel sign-in</button>'),invalid?400:200);
}

export function recoveryPage(codes) {
  return documentPage("Save your recovery codes",`<p>Your phone is connected. Store these codes in a password manager, separate from your phone. Each works once. You won’t see them again.</p>
    ${codes.map(code=>"<code>"+code+"</code>").join("")}
    <p>Keep them private. A new set replaces any older codes.</p><a class="go" href="/admin/login">Continue to Stay a Sec</a>`);
}

export function factorFailure(status) {
  const message=status===410?"The one-time setup code expired. Ask the site operator to reissue it. That won’t change your account password.":
    status===429?"Too many tries. Wait five minutes before starting over.":
    status>=500?"Staff verification is unavailable. Contact the site operator.":
    "This verification could not continue. Sign in again using the latest window.";
  return documentPage("Verification paused",`<p>${message}</p><a class="go" href="/admin/login">Return to staff sign-in</a>`,status);
}
