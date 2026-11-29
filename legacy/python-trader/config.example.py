"""config.py 예시: 이 파일을 config.py로 복사한 뒤 값을 직접 채웁니다.

키 이름은 코드가 읽는 것만 적었고 값은 비워 두었습니다. config.py는 .gitignore에 있습니다.
계좌번호는 키움 로그인 정보에서 읽으므로 여기에 적지 않습니다.
"""

STRATEGY_CONFIG = {
    "max_positions": None,          # trader/executor.py
    "max_amount_per_order": None,   # trader/executor.py, 1회 주문 최대 금액(원)
    "buy": {
        "max_buy_price": None,      # trader/strategy.py
        "min_order_amount": None,
    },
    "sell": {
        "profit_target": None,      # 예: 0.03 = +3%
        "stop_loss": None,          # 예: -0.02 = -2%
    },
}

ANALYSIS_CONFIG = {                 # data/analyzer.py, trader/strategy.py
    "ma_short": None,
    "ma_mid": None,
    "ma_long": None,
    "rsi_period": None,
    "rsi_oversold": None,
    "bollinger_period": None,
    "bollinger_std": None,
    "macd_fast": None,
    "macd_slow": None,
    "macd_signal": None,
}

CONDITIONS_CONFIG = {               # trader/strategy.py, 영웅문에 저장한 조건검색식 이름
    "condition_names": [],
}

LOG_CONFIG = {                      # utils/logger.py
    "level": None,                  # 예: "INFO"
    "file": None,                   # 예: "logs/trading.log"
    "max_size": None,
    "backup_count": None,
}
