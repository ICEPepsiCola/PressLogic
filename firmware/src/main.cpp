/**
 * Nota 仿真设备：按住说话的最小闭环。
 *
 * Wokwi 里没有可用的麦克风，所以松开按钮后上传一段固定中文。
 * 先在本机启动 docker compose，再开仿真。设备访问宿主机用 host.wokwi.internal:3780。
 *
 * 接线：LED → GPIO 2，按钮 → GPIO 4（内部上拉，按下为低）。
 */

#include <Arduino.h>
#include <HTTPClient.h>
#include <WiFi.h>

static const int LED_PIN = 2;
static const int BUTTON_PIN = 4;
static const char *WIFI_SSID = "Wokwi-GUEST";
static const char *API_HOST = "host.wokwi.internal";
static const uint16_t API_PORT = 3780;
static const char *SERIAL_NO = "NOTA-WOKWI-0001";
static const char *FIRMWARE_VERSION = "0.1.0";
static const char *CANNED_TEXT =
    "帮我创建五条日程：明天下午三点约张总吃饭；后天上午十点项目会；周五晚上七点聚餐；下周一上午九点签合同；下周三下午两点看牙医。";

static String pairingCode;
static String deviceToken;
static bool bound = false;
static bool holding = false;
static int lastStableButton = HIGH;
static int lastRawButton = HIGH;
static unsigned long lastDebounceMs = 0;
static unsigned long lastSessionMs = 0;
static const unsigned long DEBOUNCE_MS = 40;
static const unsigned long SESSION_POLL_MS = 2000;

static String jsonString(const String &json, const char *key) {
  String needle = String("\"") + key + "\":";
  int at = json.indexOf(needle);
  if (at < 0) return "";
  at += needle.length();
  while (at < (int)json.length() && json[at] == ' ') at++;
  if (at >= (int)json.length() || json[at] == 'n') return "";
  if (json[at] != '"') return "";
  at++;
  String out;
  while (at < (int)json.length() && json[at] != '"') out += json[at++];
  return out;
}

static bool jsonBool(const String &json, const char *key) {
  String needle = String("\"") + key + "\":";
  int at = json.indexOf(needle);
  if (at < 0) return false;
  at += needle.length();
  while (at < (int)json.length() && json[at] == ' ') at++;
  return json.substring(at).startsWith("true");
}

static String apiUrl(const char *path) {
  return String("http://") + API_HOST + ":" + String(API_PORT) + path;
}

static bool postJson(const char *path, const String &body, String &response, int &status) {
  HTTPClient http;
  http.setTimeout(8000);
  if (!http.begin(apiUrl(path))) {
    Serial.println("[网络] 无法连接接口");
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  status = http.POST(body);
  response = http.getString();
  http.end();
  return status > 0;
}

static void setLed(bool on) {
  digitalWrite(LED_PIN, on ? HIGH : LOW);
}

static void connectWifi() {
  Serial.print("[WiFi] 连接 ");
  Serial.println(WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, "", 6);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 15000) {
    delay(200);
    Serial.print(".");
  }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("[WiFi] 已连接，IP ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("[WiFi] 连接失败，稍后重试");
  }
}

static void announce() {
  String body = String("{\"serial\":\"") + SERIAL_NO + "\",\"firmwareVersion\":\"" + FIRMWARE_VERSION + "\"}";
  String response;
  int status = 0;
  if (!postJson("/api/device/announce", body, response, status) || status != 200) {
    Serial.print("[报到] 失败 ");
    Serial.println(status);
    Serial.println(response);
    return;
  }
  pairingCode = jsonString(response, "pairingCode");
  bound = jsonBool(response, "bound");
  Serial.println("==============================");
  Serial.print("序列号 ");
  Serial.println(SERIAL_NO);
  Serial.print("配对码 ");
  Serial.println(pairingCode);
  Serial.println("请到网页登录后绑定这台设备");
  Serial.println("==============================");
}

static void refreshSession() {
  if (pairingCode.length() == 0) {
    announce();
    return;
  }
  String body = String("{\"serial\":\"") + SERIAL_NO + "\",\"pairingCode\":\"" + pairingCode + "\"}";
  String response;
  int status = 0;
  if (!postJson("/api/device/session", body, response, status) || status != 200) {
    Serial.print("[会话] 失败 ");
    Serial.println(status);
    return;
  }
  bool nextBound = jsonBool(response, "bound");
  String nextToken = jsonString(response, "token");
  if (nextBound && nextToken.length() > 0) {
    if (!bound) Serial.println("[会话] 已绑定，可以按住按钮上传");
    bound = true;
    deviceToken = nextToken;
  } else {
    if (bound) Serial.println("[会话] 已解绑，等待重新绑定");
    bound = false;
    deviceToken = "";
  }
}

static void uploadCannedText() {
  if (!bound || deviceToken.length() == 0) {
    Serial.println("[上传] 还没绑定，先到网页输入配对码");
    return;
  }
  String key = String(SERIAL_NO) + "-" + String(millis());
  String body = String("{\"serial\":\"") + SERIAL_NO + "\",\"token\":\"" + deviceToken +
                "\",\"text\":\"" + CANNED_TEXT + "\",\"idempotencyKey\":\"" + key + "\"}";
  String response;
  int status = 0;
  setLed(true);
  Serial.println("[上传] 正在提交固定语句…");
  if (!postJson("/api/device/process", body, response, status) || (status != 200 && status != 202)) {
    Serial.print("[上传] 失败 ");
    Serial.println(status);
    Serial.println(response);
    setLed(false);
    return;
  }
  Serial.print("[上传] 已入队 jobId=");
  Serial.println(jsonString(response, "jobId"));
  Serial.println("[上传] 请到网页查看摘要和待确认");
  setLed(false);
}

static void pollButton() {
  int raw = digitalRead(BUTTON_PIN);
  if (raw != lastRawButton) {
    lastDebounceMs = millis();
    lastRawButton = raw;
  }
  if ((millis() - lastDebounceMs) < DEBOUNCE_MS) return;
  if (raw == lastStableButton) return;
  lastStableButton = raw;

  if (raw == LOW) {
    holding = true;
    setLed(true);
    Serial.println("[按钮] 按下，模拟按住说话");
  } else if (holding) {
    holding = false;
    Serial.println("[按钮] 松开，开始上传");
    uploadCannedText();
  }
}

void setup() {
  Serial.begin(115200);
  delay(400);
  pinMode(LED_PIN, OUTPUT);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  setLed(false);

  Serial.println();
  Serial.println("Nota Wokwi 仿真设备");
  connectWifi();
  if (WiFi.status() == WL_CONNECTED) announce();
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    connectWifi();
    delay(1000);
    return;
  }

  pollButton();

  if (!holding && millis() - lastSessionMs >= SESSION_POLL_MS) {
    lastSessionMs = millis();
    refreshSession();
  }
}
