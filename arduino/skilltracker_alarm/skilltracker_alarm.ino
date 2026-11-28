/*
  SkillTracker alarm — LCD + LEDs + buzzer driven over USB serial (9600 baud).

  Wiring
    LCD 16x2 (HD44780, 4-bit parallel)  RS=D7  E=D6  D4=D5  D5=D4  D6=D3  D7=D2
    Green LED  -> D8  -> 220 ohm -> GND
    Red LED    -> D9  -> 220 ohm -> GND
    Buzzer     -> D10 -> GND

  Serial protocol (one character, no newline)
    N, C  -> normal
    R     -> attack: rate limit
    S     -> attack: session takeover
    A, I  -> attack: generic
  Anything else (\r, \n, unknown) is ignored.
*/

#include <LiquidCrystal.h>

// RS, E, D4, D5, D6, D7
LiquidCrystal lcd(7, 6, 5, 4, 3, 2);

const uint8_t GREEN_LED = 8;
const uint8_t RED_LED = 9;
const uint8_t BUZZER = 10;

const unsigned long PULSE_MS = 400;  // 400 ms on, 400 ms off
const uint8_t LCD_COLUMNS = 16;

enum AlarmState : uint8_t {
  STATE_NORMAL,
  STATE_RATE,
  STATE_SESSION,
  STATE_GENERIC
};

AlarmState state = STATE_NORMAL;
AlarmState drawnState = STATE_NORMAL;
bool screenDrawn = false;

bool buzzerOn = false;
unsigned long lastPulseAt = 0;

// Print exactly 16 characters so a shorter message can never leave the tail of
// the previous line ("SESSION TAKEOVER" -> "RATE LIMIT") on screen.
void printLine(uint8_t row, const char *text) {
  char line[LCD_COLUMNS + 1];

  for (uint8_t i = 0; i < LCD_COLUMNS; i++) {
    line[i] = text[i] == '\0' ? ' ' : text[i];
  }
  line[LCD_COLUMNS] = '\0';

  lcd.setCursor(0, row);
  lcd.print(line);
}

void drawScreen() {
  if (screenDrawn && drawnState == state) return;  // only redraw on change
  drawnState = state;
  screenDrawn = true;

  if (state == STATE_NORMAL) {
    printLine(0, "NO ATTACK");
    printLine(1, "System normal");
    return;
  }

  printLine(0, "ATTACK DETECTED");

  if (state == STATE_RATE) {
    printLine(1, "RATE LIMIT");
  } else if (state == STATE_SESSION) {
    printLine(1, "SESSION TAKEOVER");
  } else {
    printLine(1, "");  // generic attack leaves line 2 blank
  }
}

void applyState() {
  bool attacking = state != STATE_NORMAL;

  digitalWrite(GREEN_LED, attacking ? LOW : HIGH);
  digitalWrite(RED_LED, attacking ? HIGH : LOW);

  if (attacking) {
    // Restart the pulse immediately so the buzzer reacts at once.
    buzzerOn = true;
    lastPulseAt = millis();
    digitalWrite(BUZZER, HIGH);
  } else {
    buzzerOn = false;
    digitalWrite(BUZZER, LOW);  // stop at once on "N"
  }

  drawScreen();
}

void setState(AlarmState next) {
  if (next == state) return;
  state = next;
  applyState();
}

void updateBuzzer() {
  if (state == STATE_NORMAL) return;

  unsigned long now = millis();
  if (now - lastPulseAt < PULSE_MS) return;

  lastPulseAt = now;
  buzzerOn = !buzzerOn;
  digitalWrite(BUZZER, buzzerOn ? HIGH : LOW);
}

void handleSerial() {
  // Drain everything available so a burst of bytes is never left in the buffer.
  while (Serial.available() > 0) {
    char c = Serial.read();

    switch (c) {
      case 'N':
      case 'C':
        setState(STATE_NORMAL);
        break;
      case 'R':
        setState(STATE_RATE);
        break;
      case 'S':
        setState(STATE_SESSION);
        break;
      case 'A':
      case 'I':
        setState(STATE_GENERIC);
        break;
      default:
        break;  // \r, \n and unknown characters
    }
  }
}

void setup() {
  pinMode(GREEN_LED, OUTPUT);
  pinMode(RED_LED, OUTPUT);
  pinMode(BUZZER, OUTPUT);

  // Known state before anything else runs.
  digitalWrite(GREEN_LED, HIGH);
  digitalWrite(RED_LED, LOW);
  digitalWrite(BUZZER, LOW);

  lcd.begin(16, 2);  // before the first lcd.* call
  Serial.begin(9600);

  // Boot state is NORMAL.
  applyState();
}

void loop() {
  handleSerial();
  updateBuzzer();
}
