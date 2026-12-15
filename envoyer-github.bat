@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo === Envoi de LeGym vers GitHub (gepetto837-alt/legym2) ===
git add .
git -c user.name="gepetto837-alt" -c user.email="gepetto837-alt@users.noreply.github.com" commit -m "LeGym"
git remote remove origin >nul 2>nul
git remote add origin https://github.com/gepetto837-alt/legym2.git
git push -u origin main
echo.
pause
