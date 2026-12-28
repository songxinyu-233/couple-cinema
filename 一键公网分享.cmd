@echo off
chcp 65001 >nul
title 情侣影视 - 一键公网分享
cd /d "%~dp0"

if not exist node_modules (
  echo 正在安装依赖...
  call npm install
  if errorlevel 1 (
    echo 依赖安装失败，请检查 Node.js / 网络后再试。
    pause
    exit /b 1
  )
)

echo 正在启动本地放映厅服务...
start "情侣影视服务（请保持运行）" cmd /k "npm start"
timeout /t 3 /nobreak >nul

echo.
echo 正在创建公网 HTTPS 链接...
echo 请复制下面显示的 https:// 链接发给对方。
echo 打开这个窗口期间链接有效；关闭窗口或超过 12 小时后请重新运行本脚本。
echo.
npx -y hostc@latest 3198

echo.
echo 公网隧道已结束。本地服务窗口如果还开着，可以手动关闭。
pause
