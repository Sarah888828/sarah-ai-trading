# 키움증권 OpenAPI+ 주식 자동매매 시스템 (legacy, 실행 불가)

> **현재 실행되지 않습니다. 고치지 않은 채 보관만 하는 코드입니다.** (2026-11-29 확인)
>
> 1. `config.py`가 저장소에 없어 `utils/logger.py`, `trader/executor.py`의 `from config import ...`에서 바로 멈춥니다. 키 이름은 `config.example.py`에 있습니다(값 없음).
> 2. 설정을 채워도 `main.py:154`의 `self.collector.data_config`는 `DataCollector`에 없는 속성이라 `AttributeError`가 납니다.
> 3. 키움 OpenAPI+는 Windows, 32비트 Python(3.8~3.11), 영웅문 로그인이 필요합니다. 이 환경에서 검증한 적이 없습니다.
> 4. `main.py`는 5분마다 키움 `SendOrder`로 **실제 주문**을 냅니다. 고쳐서 실행하려면 모의투자 계좌에서 주문 경로부터 검증하세요.
>
> 이 코드는 `apps/worker`나 `apps/market-studio`와 연결되어 있지 않습니다. 저장소 구조는 루트 `README.md`를 보세요.

## 📋 개요
Python 기반 키움증권 OpenAPI+를 활용한 주식 자동매매 시스템입니다.

## ⚙️ 사전 준비
1. **키움증권 계좌 개설** (https://www.kiwoom.com)
2. **OpenAPI+ 사용 신청** 
   - 키움증권 홈페이지 > OpenAPI+ > 사용신청
   - HTS(영웅문) 설치 필수
3. **KOA Studio 설치**
   - 키움증권 OpenAPI+ 페이지에서 KOA Studio 다운로드
   - 개발에 필요한 API 레퍼런스 제공

## 🚀 설치 및 실행

### 1. Python 가상환경 생성
```bash
python -m venv venv
source venv/bin/activate  # Mac/Linux
venv\Scripts\activate     # Windows
```

### 2. 패키지 설치
```bash
pip install -r requirements.txt
```

### 3. 설정 파일 작성
`config.example.py`를 `config.py`로 복사하고 값을 채웁니다.

### 4. 실행
```bash
python main.py
```

> ⚠️ **중요**: 키움 OpenAPI+는 32비트 Python 환경에서만 동작합니다.
> 반드시 32비트 Python(3.8~3.11)을 설치해주세요.
> Windows에서만 실행 가능합니다.

## 📁 프로젝트 구조
```
legacy/python-trader/
├── main.py                 # 메인 실행 파일
├── config.example.py       # 설정 예시 (config.py로 복사)
├── run_backtest.py         # 백테스트 실행
├── backtest/               # 백테스트 엔진과 전략 JSON
├── kiwoom/
│   ├── client.py           # 키움 OpenAPI+ 래퍼  
│   └── conditions.py       # 조건검색식
├── trader/
│   ├── strategy.py         # 매매 전략
│   └── executor.py         # 주문 실행
├── data/
│   ├── collector.py        # 시세 데이터 수집
│   └── analyzer.py         # 기술적 분석
├── db/
│   ├── models.py           # DB 모델
│   └── manager.py          # DB 관리
└── utils/
    └── logger.py           # 로깅
```

## 🛡️ 주의사항
- 실제 투자 전 반드시 **모의투자**로 충분히 테스트하세요
- 자동매매는 원금 손실의 위험이 있습니다
- API 사용량과 호출 제한을 준수하세요
- `config.py`는 `.gitignore`에 들어 있습니다. 커밋하지 마세요