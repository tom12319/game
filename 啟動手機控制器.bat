@echo off
chcp 65001 >nul
cd /d "%~dp0"

set "EXE=server\GameServer.exe"
set "SRC=server\GameServer.cs"
set "CSC=C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"

if not exist "%EXE%" (
    echo [資訊] 正在編譯免安裝本地伺服器...
    if not exist "%CSC%" (
        echo [錯誤] 找不到系統內建的 C# 編譯器：%CSC%
        pause
        exit /b 1
    )
    "%CSC%" /nologo /optimize+ /target:exe /out:"%EXE%" "%SRC%"
    if errorlevel 1 (
        echo [錯誤] 編譯失敗！
        pause
        exit /b 1
    )
)

"%EXE%" %*
pause
