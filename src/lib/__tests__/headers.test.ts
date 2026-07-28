import { setSecurityHeaders } from "../headers";

describe("setSecurityHeaders", () => {
  it("sets security headers", () => {
    const headers = new Headers();
    setSecurityHeaders(headers);

    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin"
    );
    expect(headers.get("Permissions-Policy")).toBeTruthy();
  });

  it("preserves existing headers", () => {
    const headers = new Headers({ "x-custom": "value" });
    setSecurityHeaders(headers);

    expect(headers.get("x-custom")).toBe("value");
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
  });
});
