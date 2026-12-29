// Stand-in for ArduinoJson: the drawing sources contain functions that read files; they must compile but are never called.
#pragma once
struct JsonValueStub {
  JsonValueStub operator[](const char*) const { return {}; } JsonValueStub operator[](size_t) const { return {}; } JsonValueStub operator[](int) const { return {}; }
  template <class T> T as() const { return T(); } template <class T> bool is() const { return false; } template <class T> JsonValueStub& operator=(const T&) { return *this; }
  bool isNull() const { return true; } size_t size() const { return 0; }
};
typedef JsonValueStub JsonVariant; typedef JsonValueStub JsonVariantConst; typedef JsonValueStub JsonObject; typedef JsonValueStub JsonArray; typedef JsonValueStub JsonArrayConst;
struct JsonDocument : JsonValueStub {};
template <size_t N> struct StaticJsonDocument : JsonDocument {};
